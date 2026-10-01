const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Product = require('../models/Product');
const Cart = require('../models/Cart');
const { isAuthenticated } = require('../middleware/auth');

router.get('/', isAuthenticated, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).populate('wishlist').lean();
    res.render('account/wishlist', { title: 'Your wishlist', products: user.wishlist || [] });
  } catch (err) {
    next(err);
  }
});

router.post('/add/:productId', isAuthenticated, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    const exists = user.wishlist.some((id) => String(id) === req.params.productId);
    if (!exists) {
      user.wishlist.push(req.params.productId);
      await user.save();
      req.flash('success', 'Added to wishlist.');
    } else {
      req.flash('error', 'Already in your wishlist.');
    }
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

router.post('/remove/:productId', isAuthenticated, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    user.wishlist = user.wishlist.filter((id) => String(id) !== req.params.productId);
    await user.save();
    req.flash('success', 'Removed from wishlist.');
    res.redirect('back');
  } catch (err) {
    next(err);
  }
});

router.post('/move-to-cart/:productId', isAuthenticated, async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.productId);
    if (!product) return res.redirect('/wishlist');

    let cart = await Cart.findOne({ user: req.user._id });
    if (!cart) cart = await Cart.create({ user: req.user._id, items: [] });

    const color = product.colors[0] || '';
    const size = product.sizes[0] || '';
    const stock = product.stockFor(color, size);
    if (stock > 0) {
      const existing = cart.items.find(
        (i) => String(i.product) === String(product._id) && i.color === color && i.size === size
      );
      if (existing) existing.quantity += 1;
      else
        cart.items.push({
          product: product._id,
          color,
          size,
          quantity: 1,
          priceAtAdd: product.effectivePrice ?? (product.discountPrice || product.price)
        });
      await cart.save();

      const user = await User.findById(req.user._id);
      user.wishlist = user.wishlist.filter((id) => String(id) !== req.params.productId);
      await user.save();
      req.flash('success', 'Moved to cart.');
    } else {
      req.flash('error', 'This product is out of stock.');
    }
    res.redirect('/wishlist');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
