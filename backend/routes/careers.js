const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');

const JobApplication = require('../models/JobApplication');
const User = require('../models/User');
const Notification = require('../models/Notification');
const JobPosting = require('../models/JobPosting');
const { getOpenPostings } = require('../utils/hiringCache');
const upload = require('../config/upload');
const { cvUpload } = upload;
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
    res.render('careers', {
      title: 'Careers',
      postings: await getOpenPostings(),
      selectedId: req.query.position || '',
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
      if (err.code === 'LIMIT_FILE_SIZE') message = 'Your CV file is larger than 4MB. Please use a smaller file.';
      else if (err.message) message = err.message;
      req.flash('error', message);
      return res.redirect(req.get('Referer') || '/careers');
    }
    next();
  });
}

router.post('/apply', applyLimiter, safeCvUpload, async (req, res, next) => {
  try {
    // The chosen position must still be open right now (it may have been closed/expired since the page loaded).
    const posting = /^[a-f\d]{24}$/i.test(req.body.postingId || '') ? await JobPosting.findById(req.body.postingId) : null;
    if (!posting || !posting.isCurrentlyOpen()) {
      req.flash('error', "Sorry, that position is not accepting applications right now.");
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
      req.flash('error', 'Please attach your CV/resume (PDF or Word document, max 4MB).');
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
      posting: posting._id,
      position: posting.title,
      employmentType: posting.employmentType,
      cvData: req.file.buffer,
      cvMimeType: req.file.mimetype,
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
