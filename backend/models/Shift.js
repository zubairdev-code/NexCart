const mongoose = require('mongoose');
// A planned work shift assigned to a staff member by admin/manager. start/end are 'HH:mm'.
const shiftSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true },
    start: { type: String, required: true },
    end: { type: String, required: true },
    note: { type: String, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);
shiftSchema.index({ date: 1, user: 1 });
module.exports = mongoose.model('Shift', shiftSchema);
