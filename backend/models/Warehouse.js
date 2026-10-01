const mongoose = require('mongoose');
const warehouseSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, default: '', trim: true, uppercase: true },
    address: { type: String, default: '' },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);
module.exports = mongoose.model('Warehouse', warehouseSchema);
