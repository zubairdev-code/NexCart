const mongoose = require('mongoose');

// Applications are never deleted anywhere in the app (see routes/dashboard.js) —
// once someone applies, their full details + CV stay on this document permanently,
// even after they're hired or rejected, so there's always a complete record.
const jobApplicationSchema = new mongoose.Schema(
  {
    // Applicant details (collected from the popup / /careers form)
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true },
    address: { type: String, default: '' },
    experience: { type: String, default: '' },
    education: { type: String, default: '' },
    coverLetter: { type: String, default: '' },

    // Snapshot of the position at the time they applied (kept even if the admin
    // later changes/closes the hiring campaign, so old applications stay meaningful).
    position: { type: String, default: '' },
    employmentType: { type: String, default: '' },

    // CV/resume file, stored right on the document (works on Vercel's read-only disk).
    // cvData is excluded from normal queries (select:false) so lists stay fast; it is only
    // loaded by the authenticated download route in routes/dashboard.js.
    cvData: { type: Buffer, select: false },
    cvMimeType: { type: String, default: '' },
    cvOriginalName: { type: String, default: '' },

    // If the applicant happened to be logged in (e.g. an existing customer) when
    // they applied, keep a reference — purely informational, not used for access control.
    appliedByUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // Set when the person is marked "hired" and their customer account was upgraded to
    // staff. promotedToStaff lets us safely revert ONLY that upgrade if the decision is
    // later changed (never touches accounts that were already staff/manager/admin).
    promotedToStaff: { type: Boolean, default: false },

    posting: { type: mongoose.Schema.Types.ObjectId, ref: 'JobPosting', default: null },

    // Interview scheduling (see routes/dashboard.js + utils/reminders.js)
    interviewAt: { type: Date, default: null },
    interviewMode: { type: String, enum: ['onsite', 'phone', 'video'], default: 'onsite' },
    interviewLocation: { type: String, default: '' },
    interviewNote: { type: String, default: '' },
    interviewReminderSent: { type: Boolean, default: false },

    // Staff account created for this applicant from the dashboard (when they weren't logged in).
    accountUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    // Review workflow (admin/manager only, see routes/dashboard.js)
    status: {
      type: String,
      enum: ['pending', 'reviewed', 'shortlisted', 'hired', 'rejected'],
      default: 'pending'
    },
    reviewNote: { type: String, default: '' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

jobApplicationSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('JobApplication', jobApplicationSchema);
