const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');

const JobApplication = require('../models/JobApplication');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { getCachedHiring } = require('../utils/hiringCache');
const upload = require('../config/upload');
const { cvUpload, cvFileUrl } = upload;
const { sendJobApplicationNotification } = require('../utils/mailer');

// Same style of brute-force/spam protection as auth.js's login/register limiters —
// keyed by IP, flashes a friendly message instead of a raw error.
const applyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    req.flash('error', 'Too many applications submitted from this connection. Please try again later.');
    res.redirect(req.get('Referer') || '/careers');
  }
});

/* --------------------------------- CAREERS PAGE -------------------------------- */
router.get('/', async (req, res, next) => {
  try {
    const hiring = await getCachedHiring();
    res.render('careers', {
      title: 'Careers',
      hiring,
      isOpen: hiring.isCurrentlyOpen(),
      // Already on the full apply page — don't also pop the modal up over it.
      suppressHiringPopup: true
    });
  } catch (err) {
    next(err);
  }
});

/* ----------------------------------- APPLY ------------------------------------- */
// Wraps cvUpload.single() the same way dashboard.js wraps product-image uploads:
// a bad file (wrong type / too big) becomes a friendly flash message + redirect
// instead of a raw 500 crash.
function safeCvUpload(req, res, next) {
  cvUpload.single('cv')(req, res, (err) => {
    if (err) {
      let message = 'There was a problem with your CV upload. Please try again.';
      if (err.code === 'LIMIT_FILE_SIZE') message = 'Your CV file is larger than 5MB. Please use a smaller file.';
      else if (err.message) message = err.message;
      req.flash('error', message);
      return res.redirect(req.get('Referer') || '/careers');
    }
    next();
  });
}

router.post('/apply', applyLimiter, safeCvUpload, async (req, res, next) => {
  try {
    const hiring = await getCachedHiring();
    if (!hiring.isCurrentlyOpen()) {
      req.flash('error', "Sorry, we're not accepting applications right now.");
      return res.redirect('/careers');
    }

    const name = (req.body.name || '').trim();
    const email = (req.body.email || '').trim().toLowerCase();
    const phone = (req.body.phone || '').trim();

    if (!name || !email || !phone) {
      req.flash('error', 'Name, email, and phone are required.');
      return res.redirect(req.get('Referer') || '/careers');
    }
    if (!req.file) {
      req.flash('error', 'Please attach your CV/resume (PDF or Word document, max 5MB).');
      return res.redirect(req.get('Referer') || '/careers');
    }

    const application = await JobApplication.create({
      name,
      email,
      phone,
      address: (req.body.address || '').trim(),
      experience: (req.body.experience || '').trim(),
      education: (req.body.education || '').trim(),
      coverLetter: (req.body.coverLetter || '').trim(),
      position: (req.body.position || hiring.position || '').trim(),
      employmentType: hiring.employmentType,
      cvUrl: cvFileUrl(req.file),
      cvOriginalName: req.file.originalname,
      appliedByUser: req.user ? req.user._id : null
    });

    // In-app notification for every admin + manager (their dashboards are two
    // different base paths, so build each recipient's link with their own role).
    const reviewers = await User.find({ role: { $in: ['admin', 'manager'] } }).select('_id role').lean();
    await Promise.all(
      reviewers.map((r) =>
        Notification.create({
          recipient: r._id,
          type: 'job_application',
          message: `New job application from ${application.name}${application.position ? ` for "${application.position}"` : ''}.`,
          link: `/${r.role}/hiring/applications/${application._id}`
        })
      )
    );

    // Real email, same "never throws, degrades to console log" pattern as the rest of the app.
    sendJobApplicationNotification(application).catch((e) => console.error('[careers] notify email failed:', e.message));

    req.flash('success', "Thanks! Your application has been submitted — we'll be in touch if there's a match.");
    const referer = req.get('Referer') || '';
    res.redirect(referer && !referer.includes('/careers/apply') ? referer : '/careers');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
