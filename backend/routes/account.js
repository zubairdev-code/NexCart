const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Order = require('../models/Order');
const Review = require('../models/Review');
const { isAuthenticated } = require('../middleware/auth');
const { avatarUpload, avatarFileUrl, deleteUploadedImage } = require('../config/upload');
const { AVATAR_COLORS } = require('../utils/avatar');
const { ensureReferralCode } = require('../utils/loyalty');

router.get('/', isAuthenticated, (req, res) => res.redirect('/account/profile'));

router.get('/profile', isAuthenticated, async (req, res, next) => {
  try {
    if (!req.user.referralCode) await ensureReferralCode(req.user._id);
    const [orderCount, wishlistUser, reviewCount] = await Promise.all([
      Order.countDocuments({ customer: req.user._id }),
      User.findById(req.user._id).lean(),
      Review.countDocuments({ user: req.user._id })
    ]);
    res.render('account/profile', {
      title: 'My account',
      user: wishlistUser,
      orderCount,
      wishlistCount: (wishlistUser.wishlist || []).length,
      reviewCount,
      avatarColors: AVATAR_COLORS
    });
  } catch (err) {
    next(err);
  }
});

router.post('/profile', isAuthenticated, async (req, res, next) => {
  try {
    const { name, phone } = req.body;
    await User.findByIdAndUpdate(req.user._id, { name, phone });
    req.flash('success', 'Profile updated.');
    res.redirect('/account/profile');
  } catch (err) {
    next(err);
  }
});

/* ---------------------------------- AVATAR ---------------------------------- */

router.post('/profile/avatar', isAuthenticated, (req, res, next) => {
  avatarUpload.single('avatar')(req, res, async (err) => {
    if (err) {
      req.flash('error', err.message || 'Could not upload that image.');
      return res.redirect('/account/profile');
    }
    if (!req.file) {
      req.flash('error', 'Please choose an image to upload.');
      return res.redirect('/account/profile');
    }
    try {
      const user = await User.findById(req.user._id);
      const oldAvatar = user.avatar;

      user.avatar = avatarFileUrl(req.file);
      user.avatarColor = ''; // uploaded photo takes priority over a letter-avatar color
      await user.save();

      if (oldAvatar) deleteUploadedImage(oldAvatar).catch(() => {});

      req.flash('success', 'Profile photo updated.');
      res.redirect('/account/profile');
    } catch (e) {
      next(e);
    }
  });
});

router.post('/profile/avatar-color', isAuthenticated, async (req, res, next) => {
  try {
    const color = req.body.color;
    if (!AVATAR_COLORS.includes(color)) {
      req.flash('error', 'Please choose one of the available colors.');
      return res.redirect('/account/profile');
    }
    const user = await User.findById(req.user._id);
    const oldAvatar = user.avatar;

    user.avatarColor = color;
    user.avatar = ''; // switch back to a letter-avatar in this color, replacing any uploaded photo
    await user.save();

    if (oldAvatar) deleteUploadedImage(oldAvatar).catch(() => {});

    req.flash('success', 'Avatar color updated.');
    res.redirect('/account/profile');
  } catch (err) {
    next(err);
  }
});

router.post('/profile/avatar/remove', isAuthenticated, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    const oldAvatar = user.avatar;
    user.avatar = '';
    await user.save();
    if (oldAvatar) deleteUploadedImage(oldAvatar).catch(() => {});
    req.flash('success', 'Profile photo removed.');
    res.redirect('/account/profile');
  } catch (err) {
    next(err);
  }
});

router.get('/addresses', isAuthenticated, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).lean();
    res.render('account/addresses', { title: 'Your addresses', addresses: user.addresses || [] });
  } catch (err) {
    next(err);
  }
});

router.post('/addresses', isAuthenticated, async (req, res, next) => {
  try {
    const { label, street, city, state, postalCode, country } = req.body;
    const user = await User.findById(req.user._id);
    if (user.addresses.length === 0) {
      user.addresses.push({ label, street, city, state, postalCode, country, isDefault: true });
    } else {
      user.addresses.push({ label, street, city, state, postalCode, country });
    }
    await user.save();
    req.flash('success', 'Address added.');
    res.redirect('/account/addresses');
  } catch (err) {
    next(err);
  }
});

router.post('/addresses/:addrId/delete', isAuthenticated, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    user.addresses = user.addresses.filter((a) => String(a._id) !== req.params.addrId);
    await user.save();
    req.flash('success', 'Address removed.');
    res.redirect('/account/addresses');
  } catch (err) {
    next(err);
  }
});

router.get('/reviews', isAuthenticated, async (req, res, next) => {
  try {
    const reviews = await Review.find({ user: req.user._id }).populate('product').sort({ createdAt: -1 }).lean();
    res.render('account/reviews', { title: 'Your reviews', reviews });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
