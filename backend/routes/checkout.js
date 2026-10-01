const express = require('express');
const router = express.Router();
const Cart = require('../models/Cart');
const Product = require('../models/Product');
const Order = require('../models/Order');
const Coupon = require('../models/Coupon');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { isAuthenticated } = require('../middleware/auth');
const { generateOrderNumber, generateTrackingNumber, money } = require('../utils/helpers');
const { computeTotals } = require('./cart');
const { sendOrderConfirmationEmail, sendAdminChangeNotification } = require('../utils/mailer');
const { sendOrderConfirmationMessage } = require('../utils/notify');
const { getCachedSettings, currencySymbolFor } = require('../utils/settingsCache');
const { colorImageFor } = require('../utils/helpers');
const { maxRedeemablePoints, spendPoints, ensureReferralCode } = require('../utils/loyalty');
const { autoAssignOrder } = require('../utils/assign');
const StockAlert = require('../models/StockAlert');

router.get('/', isAuthenticated, async (req, res, next) => {
  try {
    const cart = await Cart.findOne({ user: req.user._id }).populate('items.product');
    if (!cart || cart.items.length === 0) {
      req.flash('error', 'Your cart is empty.');
      return res.redirect('/cart');
    }
    const validItems = cart.items.filter((i) => i.product);
    const user = await User.findById(req.user._id).lean();
    const totals = computeTotals({ items: validItems });
    const payable = Math.max(0, totals.subtotal - (totals.discountAmount || 0));
    const redeemable = await maxRedeemablePoints(user, payable);
    res.render('checkout/index', {
      title: 'Checkout',
      items: validItems,
      totals,
      coupon: cart.coupon,
      addresses: user.addresses || [],
      user,
      loyaltyPoints: user.loyaltyPoints || 0,
      maxRedeemPoints: redeemable.max,
      pointValue: redeemable.value
    });
  } catch (err) {
    next(err);
  }
});

router.post('/place-order', isAuthenticated, async (req, res, next) => {
  try {
    const cart = await Cart.findOne({ user: req.user._id }).populate('items.product');
    if (!cart || cart.items.length === 0) {
      req.flash('error', 'Your cart is empty.');
      return res.redirect('/cart');
    }

    const { fullName, email, phone, street, city, state, postalCode, country, paymentMethod } = req.body;
    if (!fullName || !email || !phone || !street || !city || !country) {
      req.flash('error', 'Please fill in all required shipping details.');
      return res.redirect('/checkout');
    }

    // Server-side validation: recheck stock & recalculate every price. Never trust the client.
    const orderItems = [];
    for (const item of cart.items) {
      const product = await Product.findById(item.product._id);
      if (!product || !product.isActive) {
        req.flash('error', `${item.product.name || 'A product'} is no longer available.`);
        return res.redirect('/cart');
      }
      const available = product.stockFor(item.color, item.size);
      if (available < item.quantity) {
        req.flash('error', `Not enough stock for ${product.name}. Only ${available} left.`);
        return res.redirect('/cart');
      }
      const unitPrice = product.effectivePrice ?? (product.discountPrice || product.price);
      orderItems.push({
        product: product._id,
        name: product.name,
        image: colorImageFor(product, item.color),
        color: item.color,
        size: item.size,
        quantity: item.quantity,
        unitPrice,
        unitCost: product.costPrice || 0,
        lineTotal: unitPrice * item.quantity,
        _productDoc: product
      });
    }

    const subtotal = orderItems.reduce((sum, i) => sum + i.lineTotal, 0);

    let discountAmount = 0;
    let couponCode = null;
    if (cart.coupon && cart.coupon.code) {
      const coupon = await Coupon.findOne({ code: cart.coupon.code });
      if (coupon && coupon.isValidNow() && subtotal >= coupon.minOrderAmount) {
        discountAmount = coupon.computeDiscount(subtotal);
        couponCode = coupon.code;
        coupon.usedCount += 1;
        await coupon.save();
      }
    }

    const shippingFee = subtotal > 0 ? (subtotal >= 75 ? 0 : 6.99) : 0;
    const tax = Math.max(0, (subtotal - discountAmount) * 0.07);

    // Loyalty points redemption: re-checked server-side against the user's real balance and
    // the same 50%-of-payable cap shown on the checkout page — the submitted amount is only a request.
    let pointsRedeemed = 0;
    let pointsDiscount = 0;
    const requestedPoints = Math.max(0, parseInt(req.body.pointsToUse, 10) || 0);
    if (requestedPoints > 0) {
      const payable = Math.max(0, subtotal - discountAmount);
      const { max, value } = await maxRedeemablePoints(req.user, payable);
      pointsRedeemed = Math.min(requestedPoints, max);
      if (pointsRedeemed > 0) {
        const ok = await spendPoints(req.user._id, pointsRedeemed, 'Redeemed at checkout');
        if (!ok) pointsRedeemed = 0; // balance changed since the page loaded — skip rather than fail the order
        else pointsDiscount = Math.round(pointsRedeemed * value * 100) / 100;
      }
    }

    const total = Math.max(0, subtotal - discountAmount - pointsDiscount + shippingFee + tax);

    const order = await Order.create({
      orderNumber: generateOrderNumber(),
      trackingNumber: generateTrackingNumber(),
      customer: req.user._id,
      items: orderItems.map(({ _productDoc, ...rest }) => rest),
      shippingAddress: { fullName, email, phone, street, city, state, postalCode, country },
      paymentMethod: paymentMethod === 'card' ? 'card' : 'cod',
      paymentStatus: paymentMethod === 'card' ? 'paid' : 'unpaid',
      status: 'pending',
      statusHistory: [{ status: 'pending', changedBy: req.user._id, note: 'Order placed by customer' }],
      subtotal,
      discountAmount,
      couponCode,
      shippingFee,
      tax,
      total,
      pointsRedeemed,
      pointsDiscount
    });

    // Decrement stock (variant-aware) & bump soldCount
    for (const item of orderItems) {
      const product = item._productDoc;
      if (product.variants && product.variants.length > 0) {
        const v = product.variants.find(
          (vv) => (vv.color || '') === (item.color || '') && (vv.size || '') === (item.size || '')
        );
        if (v) v.stock = Math.max(0, v.stock - item.quantity);
      }
      product.stock = Math.max(0, product.stock - item.quantity);
      product.soldCount = (product.soldCount || 0) + item.quantity;
      await product.save();
    }

    cart.items = [];
    cart.coupon = { code: null, discountAmount: 0 };
    await cart.save();

    // Auto-assign to the least-busy staff member, if turned on in Settings.
    getCachedSettings()
      .then((s) => { if (s.autoAssignOrders) return autoAssignOrder(order); })
      .catch((e) => console.error('[checkout] auto-assign failed:', e.message));

    // Notify admins/managers of new order + customer confirmation
    const staffToNotify = await User.find({ role: { $in: ['admin', 'manager'] } }).select('_id');
    await Notification.insertMany([
      ...staffToNotify.map((u) => ({
        recipient: u._id,
        type: 'new_order',
        message: `New order ${order.orderNumber} placed — $${total.toFixed(2)}`,
        link: `/admin/orders/${order._id}`
      })),
      {
        recipient: req.user._id,
        type: 'order_placed',
        message: `Your order ${order.orderNumber} has been placed successfully.`,
        link: `/orders/${order._id}`
      }
    ]);

    // Real email: order confirmation with items, total, and tracking number.
    sendOrderConfirmationEmail(order).catch((e) => console.error('[checkout] confirmation email failed:', e.message));

    // WhatsApp/SMS confirmation — very common for local (COD) e-commerce.
    getCachedSettings()
      .then((s) => sendOrderConfirmationMessage(order, currencySymbolFor(s.currency)))
      .catch((e) => console.error('[checkout] confirmation message failed:', e.message));

    // Real email: let admins know a new order came in.
    sendAdminChangeNotification({
      actorName: req.user.name,
      actorRole: 'customer',
      action: 'new_order_placed',
      details: `Order ${order.orderNumber} — $${money(total)} — tracking #${order.trackingNumber}`
    }).catch((e) => console.error('[checkout] admin notify email failed:', e.message));

    req.flash('success', `Order ${order.orderNumber} placed successfully! Tracking #: ${order.trackingNumber}`);
    res.redirect(`/orders/${order._id}`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
