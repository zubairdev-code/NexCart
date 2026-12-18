const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const Cart = require('../models/Cart');
const { isGuest, isAuthenticated } = require('../middleware/auth');
const { sendPasswordResetEmail, generateCode } = require('../utils/mailer');
const { addPoints, ensureReferralCode } = require('../utils/loyalty');
const { isStrongPassword, STRONG_PASSWORD_HINT } = require('../utils/password');
const { getCachedSettings } = require('../utils/settingsCache');

const CODE_TTL_MS = 15 * 60 * 1000; // 15 minutes

// Brute-force protection. Keyed by IP (express-rate-limit's default), so it throttles
// repeated attempts against any account from the same source rather than per-account
// (which would let an attacker lock a real user out by deliberately failing their login).
function makeLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      req.flash('error', message);
      res.redirect(req.get('Referer') || '/');
    }
  });
}

const loginLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many login attempts. Please wait 15 minutes and try again.'
});
const registerLimiter = makeLimiter({
  windowMs: 60 * 60 * 1000,
  max: 8,
  message: 'Too many accounts created from this connection. Please try again later.'
});
const codeLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: 'Too many attempts. Please wait a few minutes and try again.'
});

router.get('/register', isGuest, (req, res) => {
  res.render('auth/register', { title: 'Create your account', old: {}, errors: [], ref: req.query.ref || '' });
});

router.post(
  '/register',
  isGuest,
  registerLimiter,
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('email').isEmail().withMessage('A valid email is required').normalizeEmail(),
    body('phone').trim().notEmpty().withMessage('Phone number is required'),
    body('password').custom((value) => { if (!isStrongPassword(value)) throw new Error(STRONG_PASSWORD_HINT); return true; }),
    body('confirmPassword').custom((value, { req }) => {
      if (value !== req.body.password) throw new Error('Passwords do not match');
      return true;
    })
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).render('auth/register', {
        title: 'Create your account',
        old: req.body,
        errors: errors.array(),
        ref: req.body.ref || ''
      });
    }
    try {
      const existing = await User.findOne({ email: req.body.email });
      if (existing) {
        return res.status(400).render('auth/register', {
          title: 'Create your account',
          old: req.body,
          errors: [{ msg: 'An account with this email already exists' }],
          ref: req.body.ref || ''
        });
      }
      const referrer = req.body.ref ? await User.findOne({ referralCode: req.body.ref.trim().toUpperCase() }).select('_id') : null;
      const user = await User.create({
        name: req.body.name,
        email: req.body.email,
        phone: req.body.phone,
        password: req.body.password,
        role: 'customer',
        isEmailVerified: true, // email verification is disabled — accounts are active immediately after signup
        referredBy: referrer ? referrer._id : null
      });
      await Cart.create({ user: user._id, items: [] });

      const settings = await getCachedSettings();
      if (settings.signupBonusPoints) await addPoints(user._id, settings.signupBonusPoints, 'Sign-up bonus');

      req.session.userId = user._id;
      req.flash('success', `Welcome to ${settings.storeName || res.locals.storeName}, ${user.name.split(' ')[0]}!${settings.signupBonusPoints ? ` You earned ${settings.signupBonusPoints} loyalty points.` : ''}`);
      res.redirect('/');
    } catch (err) {
      console.error(err);
      res.status(500).render('auth/register', {
        title: 'Create your account',
        old: req.body,
        errors: [{ msg: 'Something went wrong. Please try again.' }]
      });
    }
  }
);

router.get('/login', isGuest, (req, res) => {
  res.render('auth/login', { title: 'Log in', old: {}, errors: [], redirect: req.query.redirect || '' });
});

router.post('/login', isGuest, loginLimiter, async (req, res) => {
  const { email, password, redirect } = req.body;
  try {
    const user = await User.findOne({ email: (email || '').toLowerCase() });
    if (!user || !(await user.comparePassword(password))) {
      return res.status(400).render('auth/login', {
        title: 'Log in',
        old: req.body,
        errors: [{ msg: 'Invalid email or password' }],
        redirect: redirect || ''
      });
    }
    if (!user.isActive) {
      return res.status(403).render('auth/login', {
        title: 'Log in',
        old: req.body,
        errors: [{ msg: 'This account has been deactivated' }],
        redirect: ''
      });
    }
    user.lastLogin = new Date();
    await user.save();
    req.session.userId = user._id;

    let existingCart = await Cart.findOne({ user: user._id });
    if (!existingCart) await Cart.create({ user: user._id, items: [] });

    req.flash('success', `Welcome back, ${user.name.split(' ')[0]}!`);

    if (redirect) return res.redirect(redirect);
    if (user.role === 'admin') return res.redirect('/admin');
    if (user.role === 'manager') return res.redirect('/manager');
    if (user.role === 'staff') return res.redirect('/staff');
    res.redirect('/');
  } catch (err) {
    console.error(err);
    res.status(500).render('auth/login', {
      title: 'Log in',
      old: req.body,
      errors: [{ msg: 'Something went wrong. Please try again.' }],
      redirect: ''
    });
  }
});

/* ------------------------------ FORGOT PASSWORD ------------------------------ */

router.get('/forgot-password', isGuest, (req, res) => {
  res.render('auth/forgot-password', { title: 'Forgot password', errors: [], sent: false });
});

router.post('/forgot-password', isGuest, codeLimiter, async (req, res) => {
  const email = (req.body.email || '').toLowerCase().trim();
  try {
    const user = await User.findOne({ email });
    // Always show the same message whether or not the account exists,
    // so this form can't be used to discover which emails are registered.
    if (user) {
      const code = generateCode();
      user.resetPasswordCode = code;
      user.resetPasswordExpires = new Date(Date.now() + CODE_TTL_MS);
      await user.save();
      await sendPasswordResetEmail(user, code);
      req.session.pendingResetUserId = user._id;
    }
    res.render('auth/forgot-password', {
      title: 'Forgot password',
      errors: [],
      sent: true,
      email
    });
  } catch (err) {
    console.error(err);
    res.status(500).render('auth/forgot-password', {
      title: 'Forgot password',
      errors: [{ msg: 'Something went wrong. Please try again.' }],
      sent: false
    });
  }
});

router.get('/reset-password', isGuest, (req, res) => {
  if (!req.session.pendingResetUserId) {
    req.flash('error', 'Please request a password reset code first.');
    return res.redirect('/auth/forgot-password');
  }
  res.render('auth/reset-password', { title: 'Reset password', errors: [] });
});

router.post('/reset-password', isGuest, codeLimiter, async (req, res) => {
  const userId = req.session.pendingResetUserId;
  if (!userId) {
    req.flash('error', 'Please request a password reset code first.');
    return res.redirect('/auth/forgot-password');
  }
  const { code, newPassword, confirmPassword } = req.body;
  try {
    const user = await User.findById(userId);
    if (!user) {
      req.flash('error', 'Something went wrong. Please try again.');
      return res.redirect('/auth/forgot-password');
    }

    const expired = !user.resetPasswordExpires || user.resetPasswordExpires < new Date();
    if (expired || !user.resetPasswordCode || (code || '').trim() !== user.resetPasswordCode) {
      return res.status(400).render('auth/reset-password', {
        title: 'Reset password',
        errors: [{ msg: 'Incorrect or expired code. Please request a new one.' }]
      });
    }
    if (!isStrongPassword(newPassword)) {
      return res.status(400).render('auth/reset-password', {
        title: 'Reset password',
        errors: [{ msg: STRONG_PASSWORD_HINT }]
      });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).render('auth/reset-password', {
        title: 'Reset password',
        errors: [{ msg: 'Passwords do not match' }]
      });
    }

    user.password = newPassword;
    user.resetPasswordCode = null;
    user.resetPasswordExpires = null;
    await user.save();
    req.session.pendingResetUserId = null;

    req.flash('success', 'Your password has been reset. Please log in.');
    res.redirect('/auth/login');
  } catch (err) {
    console.error(err);
    res.status(500).render('auth/reset-password', {
      title: 'Reset password',
      errors: [{ msg: 'Something went wrong. Please try again.' }]
    });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

router.get('/change-password', isAuthenticated, (req, res) => {
  res.render('auth/change-password', { title: 'Change password', errors: [] });
});

router.post('/change-password', isAuthenticated, async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  try {
    const user = await User.findById(req.user._id);
    if (!(await user.comparePassword(currentPassword))) {
      return res.status(400).render('auth/change-password', {
        title: 'Change password',
        errors: [{ msg: 'Current password is incorrect' }]
      });
    }
    if (!isStrongPassword(newPassword)) {
      return res.status(400).render('auth/change-password', {
        title: 'Change password',
        errors: [{ msg: STRONG_PASSWORD_HINT }]
      });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).render('auth/change-password', {
        title: 'Change password',
        errors: [{ msg: 'Passwords do not match' }]
      });
    }
    user.password = newPassword;
    await user.save();
    req.flash('success', 'Password updated successfully.');
    res.redirect('/account/profile');
  } catch (err) {
    console.error(err);
    res.status(500).render('auth/change-password', {
      title: 'Change password',
      errors: [{ msg: 'Something went wrong.' }]
    });
  }
});

module.exports = router;
