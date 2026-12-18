const path = require('path');
const mongoose = require('mongoose');
// .env lives in the project root (one level above /backend).
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const express = require('express');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const flash = require('connect-flash');
const cookieParser = require('cookie-parser');
const methodOverride = require('method-override');
const helmet = require('helmet');
const mongoSanitize = require('express-mongo-sanitize');

const connectDB = require('./config/db');
const { loadUser, hasRole } = require('./middleware/auth');
const { money, colorImageFor } = require('./utils/helpers');
const { avatarColorFor, avatarInitial } = require('./utils/avatar');
const { getCachedSettings, currencySymbolFor } = require('./utils/settingsCache');
const { getOpenPostings } = require('./utils/hiringCache');
const { salesMiddleware } = require('./utils/sales');
const { fmtDateTime, fmtTime } = require('./utils/time');
const { t, SUPPORTED_LANGS } = require('./utils/i18n');

const app = express();

// Project layout: /backend (this server code) + /frontend (EJS views + static assets).
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || !!process.env.VERCEL;

// Behind Vercel's proxy: needed so req.ip (rate limiting) and secure cookies work correctly.
if (IS_PRODUCTION) app.set('trust proxy', 1);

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
app.locals.storeNameEnc = encodeURIComponent(app.locals.storeName).replace(/'/g, '%27');
app.locals.t = (key, vars) => t(key, 'en', { store: app.locals.storeName, ...vars });

// Security headers. Content-Security-Policy is left off deliberately: this app uses inline
// <script> blocks and onclick="" handlers throughout the views (product gallery, modals, etc.),
// and helmet's default CSP would silently break all of them. Everything else helmet sets by
// default (X-Content-Type-Options, X-Frame-Options, HSTS, etc.) is safe to enable as-is.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(FRONTEND_DIR, 'views'));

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
app.use(express.static(path.join(FRONTEND_DIR, 'public')));

// Wait for MongoDB before anything that needs it (sessions, models). Placed after
// express.static so CSS/JS/images are served even if the database is unreachable.
// Locally this resolves instantly once the server has connected at startup.
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    next(err);
  }
});

// Strips any keys starting with "$" or containing "." from req.body/query/params —
// blocks the classic NoSQL-injection trick of sending e.g. email[$ne]=null to bypass a query.
app.use(mongoSanitize());

// Sessions. Built lazily on the first request, AFTER the DB-wait middleware above has
// connected, so the session store re-uses Mongoose's single MongoDB connection (fewer
// connections on serverless) and never opens a second one at import time.
let sessionMiddleware = null;
app.use((req, res, next) => {
  if (!sessionMiddleware) {
    sessionMiddleware = session({
      secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
      resave: false,
      saveUninitialized: false,
      store: MongoStore.create({
        client: mongoose.connection.getClient(),
        collectionName: 'sessions'
      }),
      cookie: { maxAge: 1000 * 60 * 60 * 24 * 7, httpOnly: true, sameSite: 'lax', secure: IS_PRODUCTION } // 7 days
    });
  }
  sessionMiddleware(req, res, next);
});

app.use(flash());
app.use(loadUser);

// Staff accounts created by an admin/manager start with a temporary password — make them pick
// their own before doing anything else.
app.use((req, res, next) => {
  if (req.user && req.user.mustChangePassword) {
    const ok = ['/auth/change-password', '/auth/logout', '/lang', '/theme', '/api/notifications'];
    if (!ok.some((p) => req.path.startsWith(p))) {
      if (req.method === 'GET') req.flash('error', 'Please choose a new password before continuing.');
      return res.redirect('/auth/change-password');
    }
  }
  next();
});

// Scheduled sales: switch discounts on/off when their start/end time arrives.
app.use(salesMiddleware);

// Globals available to every EJS view
app.use(async (req, res, next) => {
  res.locals.messages = {
    success: req.flash('success'),
    error: req.flash('error')
  };
  res.locals.money = money;
  res.locals.colorImageFor = colorImageFor;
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

  // Hiring popup: every position that is open right now (manual switch + optional scheduled
  // dates), used by views/partials/hiring-popup.ejs on every customer/staff-facing page.
  // Never blocks rendering if it fails.
  try {
    res.locals.hiringPostings = await getOpenPostings();
    res.locals.hiringOpen = res.locals.hiringPostings.length > 0;
  } catch (e) {
    res.locals.hiringPostings = [];
    res.locals.hiringOpen = false;
  }
  res.locals.fmtDateTime = fmtDateTime;
  res.locals.fmtTime = fmtTime;

  // Language: EN (default) or UR, remembered per-session. See /lang/:code and utils/i18n.js.
  const lang = SUPPORTED_LANGS.includes(req.session.lang) ? req.session.lang : 'en';
  res.locals.lang = lang;
  res.locals.dir = lang === 'ur' ? 'rtl' : 'ltr';
  res.locals.storeNameEnc = encodeURIComponent(res.locals.storeName).replace(/'/g, '%27');
  res.locals.t = (key, vars) => t(key, lang, { store: res.locals.storeName, ...vars });

  // Theme: light (default) or dark, remembered per-session. See /theme/:mode.
  res.locals.theme = req.session.theme === 'dark' ? 'dark' : 'light';
  res.locals.currentPath = req.path;
  res.locals.appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  next();
});

// PWA manifest generated per request so the installed-app name follows Dashboard -> Settings.
app.get('/manifest.json', (req, res) => {
  const name = res.locals.storeName;
  res.type('application/manifest+json').json({
    name: `${name} — Shop smarter`,
    short_name: name.length > 12 ? name.slice(0, 12) : name,
    description: 'Electronics, fashion, home goods and more — fast shipping, easy returns.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F5F6F2',
    theme_color: '#16223A',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
    ]
  });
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
app.use('/returns', require('./routes/returns'));
app.use('/cron', require('./routes/cron'));
app.use('/api/notifications', require('./routes/notifications-api'));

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

// Exported (not started here): backend/server.js listens locally, api/index.js serves it on Vercel.
module.exports = app;
