const mongoose = require('mongoose');
// Delivery rider (not a login account) — assigned to an order so the customer can see who is delivering.
const riderSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    vehicle: { type: String, default: '' },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);
module.exports = mongoose.model('Rider', riderSchema);
