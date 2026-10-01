const express = require('express');
const router = express.Router();
const Order = require('../models/Order');
const ReturnRequest = require('../models/ReturnRequest');
const { isAuthenticated } = require('../middleware/auth');
const { sendOrderStatusEmail } = require('../utils/mailer');
const { reverseOrderPoints } = require('../utils/loyalty');
const { getCachedSettings } = require('../utils/settingsCache');

const CANCELLABLE = ['pending', 'confirmed'];

router.get('/', isAuthenticated, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pageSize = 10;
    const filter = { customer: req.user._id };
    if (req.query.status) filter.status = req.query.status;

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      Order.countDocuments(filter)
    ]);

    res.render('orders/list', {
      title: 'Your orders',
      orders,
      page,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      status: req.query.status || ''
    });
  } catch (err) {
    next(err);
  }
});

// Public order tracking — no account needed. Requires tracking number + the
// email the order was placed with, so a guessed tracking number alone can't
// be used to look up someone else's order.
router.get('/track', async (req, res, next) => {
  try {
    const trackingNumber = (req.query.trackingNumber || '').trim();
    const email = (req.query.email || '').trim().toLowerCase();

    if (!trackingNumber || !email) {
      // Show the form pre-filled with whatever was entered, but don't run a
      // lookup until both fields are present (tracking # alone isn't enough).
      return res.render('orders/track', { title: 'Track your order', order: null, notFound: false, submitted: false, trackingNumber, email });
    }

    const order = await Order.findOne({ trackingNumber, 'shippingAddress.email': email }).lean();

    if (!order) {
      return res.render('orders/track', { title: 'Track your order', order: null, notFound: true, submitted: true, trackingNumber, email });
    }

    res.render('orders/track', { title: `Tracking ${order.trackingNumber}`, order, notFound: false, submitted: true, trackingNumber, email });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', isAuthenticated, async (req, res, next) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user._id }).populate('rider').lean();
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    const [returnRequest, settings] = await Promise.all([
      ReturnRequest.findOne({ order: order._id }).lean(),
      getCachedSettings()
    ]);
    const windowDays = settings.returnWindowDays || 7;
    const returnDeadline = order.deliveredAt ? new Date(new Date(order.deliveredAt).getTime() + windowDays * 86400000) : null;
    const canReturn = order.status === 'delivered' && !returnRequest && returnDeadline && new Date() <= returnDeadline;
    res.render('orders/detail', {
      title: `Order ${order.orderNumber}`,
      order,
      cancellable: CANCELLABLE.includes(order.status),
      returnRequest,
      canReturn,
      returnWindowDays: windowDays
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/receipt', isAuthenticated, async (req, res, next) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user._id }).lean();
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    res.render('orders/receipt', { title: `Receipt ${order.orderNumber}`, order, layout: false });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', isAuthenticated, async (req, res, next) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, customer: req.user._id });
    if (!order) return res.status(404).render('errors/404', { title: 'Order not found' });
    if (!CANCELLABLE.includes(order.status)) {
      req.flash('error', 'This order can no longer be cancelled.');
      return res.redirect(`/orders/${order._id}`);
    }
    order.status = 'cancelled';
    order.cancelReason = req.body.reason || 'Cancelled by customer';
    order.statusHistory.push({ status: 'cancelled', changedBy: req.user._id, note: order.cancelReason });
    await order.save();
    reverseOrderPoints(order).catch((e) => console.error('[orders] loyalty reverse failed:', e.message));

    // Restock items
    const Product = require('../models/Product');
    for (const item of order.items) {
      const product = await Product.findById(item.product);
      if (!product) continue;
      if (product.variants && product.variants.length > 0) {
        const v = product.variants.find(
          (vv) => (vv.color || '') === (item.color || '') && (vv.size || '') === (item.size || '')
        );
        if (v) v.stock += item.quantity;
      }
      product.stock += item.quantity;
      product.soldCount = Math.max(0, product.soldCount - item.quantity);
      await product.save();
    }

    req.flash('success', 'Order cancelled.');
    sendOrderStatusEmail(order).catch((e) => console.error('[orders] cancel email failed:', e.message));
    res.redirect(`/orders/${order._id}`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
