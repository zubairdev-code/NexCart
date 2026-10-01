const User = require('../models/User');
const Cart = require('../models/Cart');

// Attaches req.user + res.locals.currentUser + res.locals.cartCount + res.locals.wishlistCount
async function loadUser(req, res, next) {
  res.locals.currentUser = null;
  res.locals.cartCount = 0;
  res.locals.wishlistCount = 0;
  try {
    if (req.session && req.session.userId) {
      const user = await User.findById(req.session.userId).lean();
      if (user && user.isActive) {
        req.user = user;
        res.locals.currentUser = user;
        res.locals.wishlistCount = (user.wishlist || []).length;
        const cart = await Cart.findOne({ user: user._id }).lean();
        if (cart) {
          res.locals.cartCount = cart.items.reduce((sum, i) => sum + i.quantity, 0);
        }
      }
    }
  } catch (err) {
    console.error('[loadUser]', err.message);
  }
  next();
}

function isAuthenticated(req, res, next) {
  if (req.user) return next();
  req.flash('error', 'Please log in to continue.');
  return res.redirect('/auth/login?redirect=' + encodeURIComponent(req.originalUrl));
}

function isGuest(req, res, next) {
  if (req.user) return res.redirect('/');
  next();
}

function hasRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      req.flash('error', 'Please log in to continue.');
      return res.redirect('/auth/login');
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).render('errors/403', { title: 'Forbidden' });
    }
    next();
  };
}

module.exports = { loadUser, isAuthenticated, isGuest, hasRole };
