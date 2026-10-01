const express = require('express');
const router = express.Router();
const Review = require('../models/Review');
const Order = require('../models/Order');
const Product = require('../models/Product');
const { isAuthenticated } = require('../middleware/auth');

async function recalcRating(productId) {
  const reviews = await Review.find({ product: productId, isHidden: false });
  const numReviews = reviews.length;
  const rating = numReviews ? reviews.reduce((s, r) => s + r.rating, 0) / numReviews : 0;
  await Product.findByIdAndUpdate(productId, { rating: rating.toFixed(1), numReviews });
}

router.post('/product/:productId', isAuthenticated, async (req, res, next) => {
  try {
    const { rating, title, text, orderId } = req.body;
    const order = await Order.findOne({
      _id: orderId,
      customer: req.user._id,
      status: 'delivered',
      'items.product': req.params.productId
    });
    if (!order) {
      req.flash('error', 'You can only review products you have purchased and received.');
      return res.redirect('back');
    }
    const existing = await Review.findOne({ product: req.params.productId, user: req.user._id, order: order._id });
    if (existing) {
      req.flash('error', 'You already reviewed this product for this order.');
      return res.redirect('back');
    }
    await Review.create({
      product: req.params.productId,
      user: req.user._id,
      order: order._id,
      rating: Math.min(5, Math.max(1, parseInt(rating) || 5)),
      title: title || 'Review',
      text: text || ''
    });
    await recalcRating(req.params.productId);
    req.flash('success', 'Thanks for your review!');
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

router.post('/:id/delete', isAuthenticated, async (req, res, next) => {
  try {
    const review = await Review.findOne({ _id: req.params.id, user: req.user._id });
    if (review) {
      const productId = review.product;
      await review.deleteOne();
      await recalcRating(productId);
    }
    req.flash('success', 'Review deleted.');
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.recalcRating = recalcRating;
