const express = require('express');
const router = express.Router();
const Order = require('../models/Order');
const ReturnRequest = require('../models/ReturnRequest');
const { isAuthenticated } = require('../middleware/auth');
const { getCachedSettings } = require('../utils/settingsCache');

router.post('/', isAuthenticated, async (req, res, next) => {
  try {
    const order = await Order.findOne({ _id: req.body.orderId, customer: req.user._id });
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    const back = `/orders/${order._id}`;
    if (order.status !== 'delivered') { req.flash('error', 'Only delivered orders can be returned.'); return res.redirect(back); }

    const settings = await getCachedSettings();
    const windowDays = settings.returnWindowDays || 7;
    const deadline = new Date((order.deliveredAt || order.updatedAt).getTime() + windowDays * 86400000);
    if (new Date() > deadline) {
      req.flash('error', `The ${windowDays}-day return window for this order has passed.`);
      return res.redirect(back);
    }
    const existing = await ReturnRequest.findOne({ order: order._id, status: { $ne: 'rejected' } });
    if (existing) { req.flash('error', 'A return request for this order already exists.'); return res.redirect(back); }

    const reason = (req.body.reason || '').trim();
    if (!reason) { req.flash('error', 'Please tell us the reason for the return.'); return res.redirect(back); }

    await ReturnRequest.create({ order: order._id, customer: req.user._id, reason, details: (req.body.details || '').trim() });
    req.flash('success', 'Return request submitted. We will review it shortly.');
    res.redirect(back);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
