const mongoose = require('mongoose');

// One document per open/closed position. Admin/Manager can run several positions at the
// same time, each with its own on/off switch and optional start/end schedule.
const jobPostingSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    employmentType: { type: String, enum: ['full-time', 'part-time', 'contract', 'internship'], default: 'full-time' },
    location: { type: String, default: '' },
    description: { type: String, default: '' },
    requirements: { type: String, default: '' },
    isOpen: { type: Boolean, default: false },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null }
  },
  { timestamps: true }
);

// Live = manual switch ON and (no dates set, or now is inside the window).
jobPostingSchema.methods.isCurrentlyOpen = function () {
  if (!this.isOpen) return false;
  const now = new Date();
  if (this.startDate && now < this.startDate) return false;
  if (this.endDate && now > this.endDate) return false;
  return true;
};

jobPostingSchema.statics.findOpenNow = function () {
  const now = new Date();
  return this.find({
    isOpen: true,
    $and: [
      { $or: [{ startDate: null }, { startDate: { $lte: now } }] },
      { $or: [{ endDate: null }, { endDate: { $gte: now } }] }
    ]
  })
    .sort({ createdAt: -1 })
    .lean();
};

module.exports = mongoose.model('JobPosting', jobPostingSchema);
