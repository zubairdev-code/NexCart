const express = require('express');
const router = express.Router();
const Cart = require('../models/Cart');
const Product = require('../models/Product');
const Coupon = require('../models/Coupon');
const { isAuthenticated } = require('../middleware/auth');

async function getOrCreateCart(userId) {
  let cart = await Cart.findOne({ user: userId });
  if (!cart) cart = await Cart.create({ user: userId, items: [] });
  return cart;
}

function computeTotals(cart) {
  const subtotal = cart.items.reduce((sum, i) => sum + i.priceAtAdd * i.quantity, 0);
  const discount = cart.coupon && cart.coupon.code ? cart.coupon.discountAmount : 0;
  const shipping = subtotal > 0 ? (subtotal >= 75 ? 0 : 6.99) : 0;
  const tax = Math.max(0, (subtotal - discount) * 0.07);
  const total = Math.max(0, subtotal - discount + shipping + tax);
  return { subtotal, discount, shipping, tax, total };
}

router.get('/', isAuthenticated, async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.user._id);
    await cart.populate('items.product');
    const validItems = cart.items.filter((i) => i.product);
    res.render('cart/index', {
      title: 'Your cart',
      items: validItems,
      totals: computeTotals({ items: validItems }),
      coupon: cart.coupon
    });
  } catch (err) {
    next(err);
  }
});

router.post('/add', isAuthenticated, async (req, res, next) => {
  try {
    const { productId, color, size, quantity } = req.body;
    const qty = Math.max(1, parseInt(quantity) || 1);
    const product = await Product.findById(productId);
    if (!product || !product.isActive) {
      req.flash('error', 'Product not available.');
      return res.redirect('back');
    }
    const availableStock = product.stockFor(color, size);
    if (availableStock < qty) {
      req.flash('error', `Only ${availableStock} unit(s) left in stock for that option.`);
      return res.redirect('back');
    }

    const cart = await getOrCreateCart(req.user._id);
    const existing = cart.items.find(
      (i) => String(i.product) === String(productId) && i.color === (color || '') && i.size === (size || '')
    );
    if (existing) {
      const newQty = existing.quantity + qty;
      if (newQty > availableStock) {
        req.flash('error', `Cannot add more — only ${availableStock} in stock.`);
        return res.redirect('back');
      }
      existing.quantity = newQty;
    } else {
      cart.items.push({
        product: product._id,
        color: color || '',
        size: size || '',
        quantity: qty,
        priceAtAdd: product.effectivePrice ?? (product.discountPrice || product.price)
      });
    }
    await cart.save();
    req.flash('success', 'Added to cart.');
    res.redirect('/cart');
  } catch (err) {
    next(err);
  }
});

router.post('/update/:itemId', isAuthenticated, async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.user._id);
    const item = cart.items.id(req.params.itemId);
    if (!item) return res.redirect('/cart');
    const qty = Math.max(1, parseInt(req.body.quantity) || 1);
    const product = await Product.findById(item.product);
    const availableStock = product ? product.stockFor(item.color, item.size) : 0;
    item.quantity = Math.min(qty, Math.max(1, availableStock));
    await cart.save();
    res.redirect('/cart');
  } catch (err) {
    next(err);
  }
});

router.post('/remove/:itemId', isAuthenticated, async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.user._id);
    cart.items = cart.items.filter((i) => String(i._id) !== req.params.itemId);
    await cart.save();
    req.flash('success', 'Item removed from cart.');
    res.redirect('/cart');
  } catch (err) {
    next(err);
  }
});

router.post('/clear', isAuthenticated, async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.user._id);
    cart.items = [];
    cart.coupon = { code: null, discountAmount: 0 };
    await cart.save();
    res.redirect('/cart');
  } catch (err) {
    next(err);
  }
});

router.post('/coupon', isAuthenticated, async (req, res, next) => {
  try {
    const code = (req.body.code || '').trim().toUpperCase();
    const cart = await getOrCreateCart(req.user._id);
    await cart.populate('items.product');
    const subtotal = cart.items.reduce((sum, i) => sum + i.priceAtAdd * i.quantity, 0);

    const coupon = await Coupon.findOne({ code });
    if (!coupon || !coupon.isValidNow()) {
      req.flash('error', 'This coupon is invalid or expired.');
      return res.redirect('/cart');
    }
    if (subtotal < coupon.minOrderAmount) {
      req.flash('error', `Minimum order of $${coupon.minOrderAmount} required for this coupon.`);
      return res.redirect('/cart');
    }
    const discount = coupon.computeDiscount(subtotal);
    cart.coupon = { code: coupon.code, discountAmount: discount };
    await cart.save();
    req.flash('success', `Coupon "${coupon.code}" applied — you saved $${discount.toFixed(2)}.`);
    res.redirect('/cart');
  } catch (err) {
    next(err);
  }
});

router.post('/coupon/remove', isAuthenticated, async (req, res, next) => {
  try {
    const cart = await getOrCreateCart(req.user._id);
    cart.coupon = { code: null, discountAmount: 0 };
    await cart.save();
    res.redirect('/cart');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.getOrCreateCart = getOrCreateCart;
module.exports.computeTotals = computeTotals;
