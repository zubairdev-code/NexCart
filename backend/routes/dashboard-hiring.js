// Hiring section of the admin/manager dashboard (registered onto the shared dashboard router).
const { generateStrongPassword } = require('../utils/password');
const JobPosting = require('../models/JobPosting');
const JobApplication = require('../models/JobApplication');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { invalidateHiringCache } = require('../utils/hiringCache');
const { parseLocalInput } = require('../utils/time');
const { sendApplicationStatusEmail, sendInterviewEmail, sendStaffAccountEmail } = require('../utils/mailer');

const APPLICATION_STATUSES = ['pending', 'reviewed', 'shortlisted', 'hired', 'rejected'];
const TYPES = ['full-time', 'part-time', 'contract', 'internship'];

module.exports = function registerHiring(router, { guard, log, canManageCatalog, PAGE_SIZE }) {
  const g = guard(canManageCatalog);

  /* ------------------------------ POSITIONS ------------------------------ */
  router.get('/hiring', g, async (req, res, next) => {
    try {
      const [postings, counts, pendingCount, totalCount, hiredCount] = await Promise.all([
        JobPosting.find().sort({ createdAt: -1 }).lean(),
        JobApplication.aggregate([{ $group: { _id: '$posting', n: { $sum: 1 } } }]),
        JobApplication.countDocuments({ status: 'pending' }),
        JobApplication.countDocuments({}),
        JobApplication.countDocuments({ status: 'hired' })
      ]);
      const appCount = {};
      counts.forEach((c) => { appCount[String(c._id)] = c.n; });
      const now = new Date();
      postings.forEach((p) => {
        p.live = p.isOpen && (!p.startDate || now >= p.startDate) && (!p.endDate || now <= p.endDate);
        p.applications = appCount[String(p._id)] || 0;
      });
      res.render('admin/hiring/postings', { title: 'Hiring', postings, pendingCount, totalCount, hiredCount });
    } catch (err) { next(err); }
  });

  router.get('/hiring/postings/new', g, (req, res) => {
    res.render('admin/hiring/posting-form', { title: 'New position', posting: null, types: TYPES });
  });

  router.get('/hiring/postings/:id/edit', g, async (req, res, next) => {
    try {
      const posting = await JobPosting.findById(req.params.id).lean();
      if (!posting) return res.status(404).render('errors/404', { title: 'Position not found' });
      res.render('admin/hiring/posting-form', { title: 'Edit position', posting, types: TYPES });
    } catch (err) { next(err); }
  });

  async function savePosting(req, res, next, posting) {
    try {
      const b = req.body;
      const title = (b.title || '').trim();
      const startDate = parseLocalInput(b.startDate, b.tzOffset);
      const endDate = parseLocalInput(b.endDate, b.tzOffset);
      const back = `${res.locals.basePath}/hiring`;
      if (!title) { req.flash('error', 'Position title is required.'); return res.redirect('back'); }
      if (startDate && endDate && endDate <= startDate) { req.flash('error', 'The end date must be after the start date.'); return res.redirect('back'); }
      const data = {
        title,
        employmentType: TYPES.includes(b.employmentType) ? b.employmentType : 'full-time',
        location: (b.location || '').trim(),
        description: (b.description || '').trim(),
        requirements: (b.requirements || '').trim(),
        isOpen: b.isOpen === 'on',
        startDate,
        endDate
      };
      const doc = posting ? Object.assign(posting, data) : new JobPosting(data);
      await doc.save();
      invalidateHiringCache();
      await log(req, posting ? 'job_position_updated' : 'job_position_created', `${title} — ${data.isOpen ? 'ON' : 'OFF'}`);
      req.flash('success', posting ? 'Position updated.' : 'Position created.');
      res.redirect(back);
    } catch (err) { next(err); }
  }

  router.post('/hiring/postings', g, (req, res, next) => savePosting(req, res, next, null));
  router.post('/hiring/postings/:id', g, async (req, res, next) => {
    try {
      const posting = await JobPosting.findById(req.params.id);
      if (!posting) return res.status(404).render('errors/404', { title: 'Position not found' });
      savePosting(req, res, next, posting);
    } catch (err) { next(err); }
  });

  router.post('/hiring/postings/:id/toggle', g, async (req, res, next) => {
    try {
      const posting = await JobPosting.findById(req.params.id);
      if (!posting) return res.status(404).render('errors/404', { title: 'Position not found' });
      posting.isOpen = !posting.isOpen;
      await posting.save();
      invalidateHiringCache();
      await log(req, 'job_position_toggled', `${posting.title} -> ${posting.isOpen ? 'ON' : 'OFF'}`);
      req.flash('success', `"${posting.title}" is now ${posting.isOpen ? 'ON' : 'OFF'}.`);
      res.redirect(`${res.locals.basePath}/hiring`);
    } catch (err) { next(err); }
  });

  // Deleting a POSITION never deletes applications — each application keeps its own copy of the title.
  router.post('/hiring/postings/:id/delete', g, async (req, res, next) => {
    try {
      const posting = await JobPosting.findByIdAndDelete(req.params.id);
      invalidateHiringCache();
      if (posting) await log(req, 'job_position_deleted', posting.title);
      req.flash('success', 'Position deleted. Its applications are still saved.');
      res.redirect(`${res.locals.basePath}/hiring`);
    } catch (err) { next(err); }
  });

  /* ----------------------------- APPLICATIONS ----------------------------- */
  router.get('/hiring/applications', g, async (req, res, next) => {
    try {
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const filter = {};
      if (APPLICATION_STATUSES.includes(req.query.status)) filter.status = req.query.status;
      if (/^[a-f\d]{24}$/i.test(req.query.posting || '')) filter.posting = req.query.posting;
      if (req.query.q) {
        const rx = { $regex: req.query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
        filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { position: rx }];
      }
      const [applications, total, counts] = await Promise.all([
        JobApplication.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
        JobApplication.countDocuments(filter),
        JobApplication.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])
      ]);
      const statusCounts = {};
      counts.forEach((c) => { statusCounts[c._id] = c.n; });
      res.render('admin/hiring/applications', {
        title: 'Applications', applications, total, page,
        totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
        statusCounts, statuses: APPLICATION_STATUSES, query: req.query
      });
    } catch (err) { next(err); }
  });

  router.get('/hiring/applications/:id', g, async (req, res, next) => {
    try {
      const application = await JobApplication.findById(req.params.id)
        .populate('reviewedBy', 'name role')
        .populate('appliedByUser', 'name email role')
        .populate('accountUser', 'name email role')
        .lean();
      if (!application) return res.status(404).render('errors/404', { title: 'Application not found' });
      res.render('admin/hiring/detail', { title: `Application — ${application.name}`, application, statuses: APPLICATION_STATUSES });
    } catch (err) { next(err); }
  });

  // CVs are stored in MongoDB (never in a public folder); this authenticated route is the only way to open one.
  router.get('/hiring/applications/:id/cv', g, async (req, res, next) => {
    try {
      const application = await JobApplication.findById(req.params.id).select('+cvData');
      if (!application || !application.cvData || !application.cvData.length) {
        return res.status(404).render('errors/404', { title: 'CV not found' });
      }
      const safeName = (application.cvOriginalName || 'cv').replace(/[^\w.\- ]+/g, '_');
      res.set({
        'Content-Type': application.cvMimeType || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Content-Length': application.cvData.length,
        'X-Content-Type-Options': 'nosniff'
      });
      res.send(application.cvData);
    } catch (err) { next(err); }
  });

  router.post('/hiring/applications/:id/status', g, async (req, res, next) => {
    try {
      const application = await JobApplication.findById(req.params.id);
      if (!application) return res.status(404).render('errors/404', { title: 'Application not found' });
      const back = `${res.locals.basePath}/hiring/applications/${application._id}`;
      if (!APPLICATION_STATUSES.includes(req.body.status)) { req.flash('error', 'Invalid status.'); return res.redirect(back); }

      const previousStatus = application.status;
      application.status = req.body.status;
      application.reviewNote = (req.body.reviewNote || '').trim();
      application.reviewedBy = req.user._id;
      application.reviewedAt = new Date();

      // Hired -> upgrade the applicant's own customer account to staff (only if they were logged in when
      // applying — never promote an account just because an email matched).
      let accountMessage = '';
      if (application.status === 'hired' && application.appliedByUser) {
        const account = await User.findById(application.appliedByUser);
        if (account && account.role === 'customer') {
          account.role = 'staff';
          await account.save();
          application.promotedToStaff = true;
          application.accountUser = account._id;
          await Notification.create({
            recipient: account._id, type: 'hiring',
            message: `Congratulations! You've been selected${application.position ? ` as ${application.position}` : ''}. Your account is now a staff account — open your staff dashboard to get started.`,
            link: '/staff'
          });
          await log(req, 'user_promoted_to_staff', `${account.email} (hired: ${application.position || 'no position'})`);
          accountMessage = ` Their account (${account.email}) is now a staff account and can be assigned orders.`;
        } else if (account && account.role !== 'customer') {
          accountMessage = ` Their account (${account.email}) already has the "${account.role}" role, so it was left unchanged.`;
        }
      } else if (application.status === 'hired' && !application.accountUser) {
        accountMessage = ' They were not logged in when applying — use "Create staff account" on this page to make their login.';
      }

      // Decision changed away from "hired": undo ONLY the upgrade this feature made.
      if (previousStatus === 'hired' && application.status !== 'hired' && application.promotedToStaff && application.appliedByUser) {
        const account = await User.findById(application.appliedByUser);
        if (account && account.role === 'staff') {
          account.role = 'customer';
          await account.save();
          await log(req, 'user_demoted_to_customer', `${account.email} (hiring decision changed to ${application.status})`);
          accountMessage = ` Their account (${account.email}) was returned to a customer account.`;
        }
        application.promotedToStaff = false;
      }

      await application.save();
      await log(req, 'job_application_' + application.status, `${application.name} (${application.position || 'no position'})`);

      // Tell the applicant (shortlisted / hired / rejected) — only when the status actually changed.
      let emailMessage = '';
      if (previousStatus !== application.status && ['shortlisted', 'hired', 'rejected'].includes(application.status)) {
        sendApplicationStatusEmail(application).catch((e) => console.error('[hiring] status email failed:', e.message));
        emailMessage = ` The applicant was emailed (${application.email}).`;
      }
      req.flash('success', (application.status === 'hired'
        ? `${application.name} has been marked as hired. Their full details and CV stay saved on record.`
        : `Application marked as ${application.status}.`) + accountMessage + emailMessage);
      res.redirect(back);
    } catch (err) { next(err); }
  });

  /* ---- Create a staff login for a hired applicant who wasn't logged in when applying ---- */
  router.post('/hiring/applications/:id/create-account', g, async (req, res, next) => {
    try {
      const application = await JobApplication.findById(req.params.id);
      if (!application) return res.status(404).render('errors/404', { title: 'Application not found' });
      const back = `${res.locals.basePath}/hiring/applications/${application._id}`;
      if (application.status !== 'hired') { req.flash('error', 'Mark the applicant as Hired first.'); return res.redirect(back); }
      if (application.accountUser || application.appliedByUser) { req.flash('error', 'This applicant already has an account linked.'); return res.redirect(back); }

      const existing = await User.findOne({ email: application.email });
      if (existing) {
        req.flash('error', `An account with ${application.email} already exists (role: ${existing.role}). Ask the applicant to log in and apply again, or an admin can change that account's role from Users & staff.`);
        return res.redirect(back);
      }
      const tempPassword = generateStrongPassword();
      const user = await User.create({
        name: application.name, email: application.email, phone: application.phone,
        password: tempPassword, role: 'staff', isEmailVerified: true, mustChangePassword: true
      });
      application.accountUser = user._id;
      await application.save();
      await log(req, 'staff_account_created_from_hiring', `${user.email} (${application.position || 'no position'})`);
      sendStaffAccountEmail(user, tempPassword).catch((e) => console.error('[hiring] account email failed:', e.message));
      req.flash('success', `Staff account created for ${user.email}. Their login details were emailed — they must choose a new password on first login.`);
      res.redirect(back);
    } catch (err) { next(err); }
  });

  /* ------------------------------- Interview ------------------------------- */
  router.post('/hiring/applications/:id/interview', g, async (req, res, next) => {
    try {
      const application = await JobApplication.findById(req.params.id);
      if (!application) return res.status(404).render('errors/404', { title: 'Application not found' });
      const back = `${res.locals.basePath}/hiring/applications/${application._id}`;
      const at = parseLocalInput(req.body.interviewAt, req.body.tzOffset);
      if (!at || at <= new Date()) { req.flash('error', 'Pick a valid interview date and time in the future.'); return res.redirect(back); }
      application.interviewAt = at;
      application.interviewMode = ['onsite', 'phone', 'video'].includes(req.body.interviewMode) ? req.body.interviewMode : 'onsite';
      application.interviewLocation = (req.body.interviewLocation || '').trim();
      application.interviewNote = (req.body.interviewNote || '').trim();
      application.interviewReminderSent = false;
      if (['pending', 'reviewed'].includes(application.status)) application.status = 'shortlisted';
      application.reviewedBy = req.user._id;
      application.reviewedAt = new Date();
      await application.save();
      await log(req, 'interview_scheduled', `${application.name} — ${at.toISOString()}`);
      sendInterviewEmail(application).catch((e) => console.error('[hiring] interview email failed:', e.message));
      req.flash('success', `Interview scheduled and ${application.email} was emailed. A reminder goes out automatically the day before.`);
      res.redirect(back);
    } catch (err) { next(err); }
  });

  router.post('/hiring/applications/:id/interview/clear', g, async (req, res, next) => {
    try {
      const application = await JobApplication.findById(req.params.id);
      if (!application) return res.status(404).render('errors/404', { title: 'Application not found' });
      application.interviewAt = null;
      application.interviewReminderSent = false;
      await application.save();
      req.flash('success', 'Interview removed.');
      res.redirect(`${res.locals.basePath}/hiring/applications/${application._id}`);
    } catch (err) { next(err); }
  });
};
