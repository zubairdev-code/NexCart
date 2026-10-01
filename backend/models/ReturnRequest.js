const mongoose = require('mongoose');
const returnRequestSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true },
    details: { type: String, default: '' },
    status: { type: String, enum: ['requested', 'approved', 'rejected', 'refunded'], default: 'requested' },
    refundAmount: { type: Number, default: 0 },
    adminNote: { type: String, default: '' },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null }
  },
  { timestamps: true }
);
returnRequestSchema.index({ order: 1 });
module.exports = mongoose.model('ReturnRequest', returnRequestSchema);
