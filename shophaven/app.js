require('dotenv').config();
const express = require('express');
const path = require('path');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const flash = require('connect-flash');
const cookieParser = require('cookie-parser');
const methodOverride = require('method-override');
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');

const connectDB = require('./config/db');
const { loadUser, hasRole } = require('./middleware/auth');
const { money } = require('./utils/helpers');
const { avatarColorFor, avatarInitial } = require('./utils/avatar');
const { getCachedSettings, currencySymbolFor } = require('./utils/settingsCache');
const { getCachedHiring } = require('./utils/hiringCache');
const { t, SUPPORTED_LANGS } = require('./utils/i18n');

const app = express();
const PORT = process.env.PORT || 3000;

connectDB();

// App-level defaults for every render, regardless of where in the middleware
// chain a request failed. Request-level middleware below overrides these with
// real per-request values — but if an error happens *before* that middleware
// runs (e.g. the session store hiccups), these fallbacks stop the error page
// itself from crashing with "storeName is not defined" etc.
app.locals.storeName = process.env.STORE_NAME || 'Veylo';
app.locals.currentUser = null;
app.locals.cartCount = 0;
app.locals.wishlistCount = 0;
app.locals.messages = { success: [], error: [] };
app.locals.money = money;
app.locals.avatarColorFor = avatarColorFor;
app.locals.avatarInitial = avatarInitial;
app.locals.currencySymbol = '$';
app.locals.currencyCode = 'USD';
app.locals.appUrl = process.env.APP_URL || '';
app.locals.lang = 'en';
app.locals.dir = 'ltr';
app.locals.theme = 'light';
app.locals.t = (key, vars) => t(key, 'en', vars);

// Security headers. Content-Security-Policy is left off deliberately: this app uses inline
// <script> blocks and onclick="" handlers throughout the views (product gallery, modals, etc.),
// and helmet's default CSP would silently break all of them. Everything else helmet sets by
// default (X-Content-Type-Options, X-Frame-Options, HSTS, etc.) is safe to enable as-is.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Body parsing & static
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());
app.use(methodOverride(function (req) {
  // Support both a hidden form field and a ?_method= query param (used throughout the admin views)
  if (req.body && req.body._method) {
    const method = req.body._method;
    delete req.body._method;
    return method;
  }
  if (req.query && req.query._method) {
    return req.query._method;
  }
}));
app.use(express.static(path.join(__dirname, 'public')));

// Strips any keys starting with "$" or containing "." from req.body/query/params —
// blocks the classic NoSQL-injection trick of sending e.g. email[$ne]=null to bypass a query.
app.use(mongoSanitize());

// Sessions
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({
      mongoUrl: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/veylo',
      collectionName: 'sessions'
    }),
    cookie: { maxAge: 1000 * 60 * 60 * 24 * 7 } // 7 days
  })
);

app.use(flash());
app.use(loadUser);

// Globals available to every EJS view
app.use(async (req, res, next) => {
  res.locals.messages = {
    success: req.flash('success'),
    error: req.flash('error')
  };
  res.locals.money = money;
  res.locals.avatarColorFor = avatarColorFor;
  res.locals.avatarInitial = avatarInitial;

  // Store identity + currency: driven by admin-configured store settings (cached,
  // see utils/settingsCache.js), NOT the .env STORE_NAME — so a name change made on
  // Dashboard → Settings shows up everywhere (navbar, footer, emails, PDFs, AI
  // assistant, etc.) without needing a restart. .env / 'Veylo' is only the fallback
  // used if the settings document can't be read (e.g. DB hiccup).
  try {
    const settings = await getCachedSettings();
    res.locals.storeName = settings.storeName || process.env.STORE_NAME || 'Veylo';
    res.locals.storeEmail = settings.storeEmail || process.env.STORE_EMAIL || '';
    res.locals.storePhone = settings.storePhone || process.env.STORE_PHONE || '';
    res.locals.storeAddress = settings.storeAddress || process.env.STORE_ADDRESS || '';
    res.locals.currencySymbol = currencySymbolFor(settings.currency);
    res.locals.currencyCode = settings.currency;
  } catch (e) {
    res.locals.storeName = process.env.STORE_NAME || 'Veylo';
    res.locals.storeEmail = process.env.STORE_EMAIL || '';
    res.locals.storePhone = process.env.STORE_PHONE || '';
    res.locals.storeAddress = process.env.STORE_ADDRESS || '';
    res.locals.currencySymbol = '$';
    res.locals.currencyCode = 'USD';
  }

  // Hiring popup: is the current campaign open (manual toggle + optional scheduled
  // dates), and its details — used by views/partials/hiring-popup.ejs on every
  // customer/staff-facing page (see footer.ejs). Never blocks rendering if it fails.
  try {
    const hiring = await getCachedHiring();
    res.locals.hiring = hiring;
    res.locals.hiringOpen = hiring.isCurrentlyOpen();
  } catch (e) {
    res.locals.hiring = null;
    res.locals.hiringOpen = false;
  }

  // Language: EN (default) or UR, remembered per-session. See /lang/:code and utils/i18n.js.
  const lang = SUPPORTED_LANGS.includes(req.session.lang) ? req.session.lang : 'en';
  res.locals.lang = lang;
  res.locals.dir = lang === 'ur' ? 'rtl' : 'ltr';
  res.locals.t = (key, vars) => t(key, lang, vars);

  // Theme: light (default) or dark, remembered per-session. See /theme/:mode.
  res.locals.theme = req.session.theme === 'dark' ? 'dark' : 'light';
  res.locals.currentPath = req.path;
  res.locals.appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  next();
});

// Language toggle: EN <-> UR, remembered in the session.
app.get('/lang/:code', (req, res) => {
  if (SUPPORTED_LANGS.includes(req.params.code)) {
    req.session.lang = req.params.code;
  }
  const back = req.get('Referer');
  res.redirect(back && back.startsWith(`${req.protocol}://${req.get('host')}`) ? back : '/');
});

// Theme toggle: light <-> dark, remembered in the session.
app.get('/theme/:mode', (req, res) => {
  req.session.theme = req.params.mode === 'dark' ? 'dark' : 'light';
  const back = req.get('Referer');
  res.redirect(back && back.startsWith(`${req.protocol}://${req.get('host')}`) ? back : '/');
});

// Routes
app.use('/api/chat', require('./routes/chat'));
app.use('/', require('./routes/home'));
app.use('/auth', require('./routes/auth'));
app.use('/products', require('./routes/products'));
app.use('/cart', require('./routes/cart'));
app.use('/wishlist', require('./routes/wishlist'));
app.use('/checkout', require('./routes/checkout'));
app.use('/orders', require('./routes/orders'));
app.use('/reviews', require('./routes/reviews'));
app.use('/comments', require('./routes/comments'));
app.use('/account', require('./routes/account'));
app.use('/careers', require('./routes/careers'));

// Admin / Manager / Staff dashboards share one router; each mount sets its own
// base path + role gate, and individual actions inside are further permission-checked.
const dashboardRouter = require('./routes/dashboard');
function attachDashboardContext(basePath, roleLabel) {
  return (req, res, next) => {
    res.locals.basePath = basePath;
    res.locals.dashboardRole = roleLabel;
    next();
  };
}
app.use('/admin', attachDashboardContext('/admin', 'admin'), hasRole('admin'), dashboardRouter);
app.use('/manager', attachDashboardContext('/manager', 'manager'), hasRole('admin', 'manager'), dashboardRouter);
app.use('/staff', attachDashboardContext('/staff', 'staff'), hasRole('admin', 'manager', 'staff'), dashboardRouter);

// 404
app.use((req, res) => {
  res.status(404).render('errors/404', { title: 'Page not found' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).render('errors/500', {
    title: 'Something went wrong',
    error: process.env.NODE_ENV === 'development' ? err : {}
  });
});

app.listen(PORT, () => {
  console.log(`[server] Veylo running at http://localhost:${PORT}`);
});
