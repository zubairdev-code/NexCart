const mongoose = require('mongoose');

// Singleton document (like Setting.js) that controls the storefront "We're hiring"
// popup + /careers page. Admin/Manager can flip it on/off manually, and/or schedule
// a start/end date — see isCurrentlyOpen() below for how the two combine.
const hiringSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'hiring', unique: true },

    // Manual on/off switch, set from Dashboard -> Hiring.
    isOpen: { type: Boolean, default: false },

    // What shoppers/staff see in the popup + on /careers.
    title: { type: String, default: "We're hiring!" },
    position: { type: String, default: '' },
    employmentType: {
      type: String,
      enum: ['full-time', 'part-time', 'contract', 'internship'],
      default: 'full-time'
    },
    location: { type: String, default: '' },
    description: { type: String, default: '' },
    requirements: { type: String, default: '' },

    // Optional scheduling window. If set, the campaign only shows as "open" while
    // now() falls inside [startDate, endDate], on top of the isOpen switch above —
    // so an admin can flip isOpen on ahead of time and let the dates gate it live.
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null }
  },
  { timestamps: true }
);

hiringSchema.statics.getHiring = async function () {
  let h = await this.findOne({ key: 'hiring' });
  if (!h) h = await this.create({ key: 'hiring' });
  return h;
};

// Single source of truth for "is the popup/apply-form currently active" —
// used both server-side (routes/careers.js, app.js locals) and mirrored in views.
hiringSchema.methods.isCurrentlyOpen = function () {
  if (!this.isOpen) return false;
  const now = new Date();
  if (this.startDate && now < this.startDate) return false;
  if (this.endDate && now > this.endDate) return false;
  return true;
};

module.exports = mongoose.model('Hiring', hiringSchema);
