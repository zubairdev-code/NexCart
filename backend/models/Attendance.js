const mongoose = require('mongoose');
// One row per staff member per day. `date` is 'YYYY-MM-DD' in the store timezone (utils/time.js).
const attendanceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true },
    checkIn: { type: Date, default: null },
    checkOut: { type: Date, default: null }
  },
  { timestamps: true }
);
attendanceSchema.index({ user: 1, date: 1 }, { unique: true });
module.exports = mongoose.model('Attendance', attendanceSchema);
