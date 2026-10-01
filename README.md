> **Project layout (updated):** the code is now split into `backend/` (Express server: `app.js`, `server.js`, `config/`, `models/`, `routes/`, `middleware/`, `utils/`, `seed/`, `scripts/`, `test/`, `i18n/`) and `frontend/` (`views/` EJS templates + `public/` CSS/JS/images). Vercel's entry point is `api/index.js`. Paths written below like `routes/…`, `views/…`, `public/…` now live under `backend/` or `frontend/`. Run commands (`npm start`, `npm run seed`, …) from the project root. See **DEPLOY.md** for Vercel.

# Veylo — Full-Stack E-Commerce Marketplace

A complete, working e-commerce marketplace built with **Node.js, Express, MongoDB, Mongoose, and EJS** (no React, no TypeScript, no Next.js). Every button, form, and workflow described below is wired to a real database — there are no static mockups or placeholder actions.

---

## 1. Tech stack

- **Backend:** Node.js, Express.js, MongoDB, Mongoose
- **Views:** EJS (server-rendered), Bootstrap 5, Font Awesome
- **Auth:** express-session + connect-mongo (sessions stored in MongoDB), bcryptjs for password hashing
- **Email:** Nodemailer (SMTP) — signup verification codes, password reset codes, order confirmation, order status updates, and admin change-notification emails
- **Image storage:** Cloudinary (falls back to local disk automatically if not configured — see section 12)
- **WhatsApp/SMS:** Twilio (order confirmation + status updates; falls back to console logging if not configured)
- **Exports:** CSV (products, orders) and PDF sales reports via `pdfkit`
- **Localisation:** USD/PKR currency switch and an English/Urdu (RTL) language toggle
- **Also included:** dark mode, product comparison, recently-viewed tracking, image zoom, frequently-bought-together, SEO (meta/OG tags, sitemap.xml), PWA (installable, service worker), and an AI shopping assistant chat widget (Claude API)
- **Uploads:** Multer (product images), stored in `public/uploads`
- **Other:** connect-flash (flash messages), method-override (PUT/DELETE from HTML forms), express-validator, dotenv

---

## 2. Project structure

```
veylo/
├── app.js                  # App entrypoint — middleware, sessions, route mounting
├── package.json
├── .env.example
├── config/
│   ├── db.js                # MongoDB connection
│   └── upload.js             # Multer config for product images
├── middleware/
│   └── auth.js               # loadUser, isAuthenticated, isGuest, hasRole
├── models/
│   ├── User.js                # Roles: customer, staff, manager, admin
│   ├── Category.js
│   ├── Product.js             # Variants (color/size), images, specs, flags
│   ├── Cart.js
│   ├── Order.js               # Status history, shipping, payment
│   ├── Review.js
│   ├── Comment.js             # Product Q&A
│   ├── Coupon.js
│   ├── Notification.js
│   ├── Activity.js            # Admin audit log
│   └── Setting.js             # Store-wide settings singleton
├── routes/
│   ├── home.js, auth.js, products.js, cart.js, wishlist.js,
│   │   checkout.js, orders.js, reviews.js, comments.js, account.js
│   └── dashboard.js           # Shared admin/manager/staff dashboard router
│                               # (mounted 3x in app.js at /admin, /manager, /staff,
│                               #  each action is permission-checked by role)
├── utils/
│   └── helpers.js             # money formatting, slugify, order number/SKU generation
├── views/
│   ├── partials/               # navbar, footer, head, flash, product-card, pagination,
│   │                            # dash-sidebar, dash-topbar, account-sidebar
│   ├── home.ejs
│   ├── auth/, products/, cart/, checkout/, orders/, account/
│   ├── admin/                  # dashboard, products, categories, orders, customers,
│   │                            # users, reviews, comments, coupons, reports,
│   │                            # notifications, activity, settings, inventory
│   └── errors/                 # 404, 403, 500
├── public/
│   ├── css/style.css
│   ├── js/main.js
│   └── uploads/                # uploaded product images land here
└── seed/
    └── seed.js                 # Demo data generator
```

---

## 3. Setup instructions

### Prerequisites
- Node.js 18+
- A MongoDB instance — either:
  - **Local:** install MongoDB Community Server and run `mongod`, or
  - **Cloud:** a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster (get its connection string)

### Install & configure

```bash
cd veylo
npm install
cp .env.example .env
```

Edit `.env`:

```
PORT=3000
MONGO_URI=mongodb://127.0.0.1:27017/veylo
SESSION_SECRET=replace-with-a-long-random-string
NODE_ENV=development
STORE_NAME=Veylo
STORE_EMAIL=support@veylo.example
STORE_PHONE=+1 (555) 010-2938
STORE_ADDRESS=48 Market Row, Portland, OR 97201
```

If you're using Atlas, replace `MONGO_URI` with your Atlas connection string (e.g. `mongodb+srv://user:pass@cluster.mongodb.net/veylo`).

### Seed the database

This creates categories, 53 realistic products (with color/size variants, images, pricing, ratings), demo user accounts for every role, sample coupons, and a couple of sample orders so you can immediately test reviews and order management.

```bash
npm run seed
```

### Run the app

```bash
npm run dev     # with nodemon (auto-restart)
# or
npm start       # plain node
```

Visit **http://localhost:3000**.

---

## 4. Demo login credentials

All demo accounts use the password: **`Passw0rd!`**

| Role      | Email                     |
|-----------|----------------------------|
| Admin     | admin@veylo.example         |
| Manager   | manager@veylo.example       |
| Staff     | staff@veylo.example         |
| Customer  | customer@veylo.example      |
| Customer  | jordan@veylo.example        |

Admin/manager/staff are redirected to their dashboard on login; customers land on the storefront.

---

## 5. Role permissions

Role-based access control is enforced by `middleware/auth.js` (`hasRole(...)`) at the router-mount level, plus per-action `guard()` checks inside `routes/dashboard.js` for finer-grained permissions.

**Customer** — browse/search/filter/sort products, select variant + quantity, cart, wishlist, checkout (COD or demo card payment), order history, tracking, cancel eligible orders, review purchased/delivered products, product Q&A, profile/address book, change password.

**Staff** (`/staff`) — dashboard with assigned orders, view all orders, update order status, view products/customers, quick stock updates (without full product edit rights). Cannot edit/delete products or categories, cannot manage users, cannot access coupons/settings.

**Manager** (`/manager`) — everything Staff can do, plus full product & category CRUD, inventory management, order assignment to staff, review/comment moderation, sales & reports. Cannot manage user roles/admins, cannot touch coupons or store settings (admin-only in this build).

**Admin** (`/admin`) — everything above, plus user management (create/promote/demote/deactivate staff, managers, admins), coupon CRUD, activity/audit log, and store settings (name, contact info, low-stock threshold, shipping/tax config).

The three dashboards share one implementation (`routes/dashboard.js`) mounted at three different base paths — this keeps behavior consistent while still enforcing distinct capabilities per role.

---

## 6. Feature checklist

- **Auth:** register/login/logout, bcrypt-hashed passwords, sessions in MongoDB, change password, role-based redirects and route protection
- **Catalog:** search (MongoDB text index), filters (category, brand, price range, rating, color, size, availability, discount — all combinable), sorting (price, newest, best-selling, rating, discount), pagination, live search suggestions
- **Product detail:** image gallery with thumbnails, color/size variant selection with live stock/price updates, quantity selector, tabs (description, specs, shipping/returns, reviews, Q&A), related products
- **Cart:** add/update/remove/clear, variant-aware stock validation, coupon apply/remove, live totals (subtotal/discount/shipping/tax/total)
- **Checkout:** shipping form (with saved-address autofill), COD or simulated card payment, **all prices and stock are re-verified server-side** — the client never dictates the final price
- **Orders:** order numbers, status history, visual tracking timeline, cancellation (with automatic restock), printable receipt (A4/thermal-friendly)
- **Reviews & Q&A:** one review per purchased/delivered order, star ratings with distribution bars, moderation (hide/delete) for manager/admin
- **Admin/Manager/Staff dashboards:** revenue/orders/products/customers stats, mini revenue chart, sales-by-category breakdown, recent orders/customers/reviews tables, low-stock alerts, full product/category CRUD with image upload, inventory overview, order management with staff assignment, customer directory, user & role management, coupon CRUD, sales reports with date-range filters, notifications, audit/activity log, store settings
- **Security:** hashed passwords, session-based auth, role middleware on every protected route, server-side input validation, server-side price/stock recalculation at checkout, environment-variable secrets
- **UX states:** empty cart/wishlist/orders/reviews/search-results, out-of-stock/low-stock indicators, custom 404/403/500 pages, flash-message toasts

---

## 7. Notes & honest limitations

- **Product images** are seeded from Unsplash's keyword-based source endpoint (category/product-relevant, not hand-curated exact-match photography). Swap in your own image URLs or uploads any time via the admin product form.
- **Online payment** is an intentionally simulated/demo flow — no real payment processor is contacted and no funds move, per the original spec's request for a "safe demo payment flow."
- **Email** (password reset, order confirmations via email) is not wired up — nodemailer was listed as optional in the spec and no SMTP credentials were provided. In-app notifications are fully functional instead.
- Coupons and store Settings are scoped to **admin only** in this build (Manager gets full catalog/order/report access, matching the spec's manager permission list, which didn't include coupons or system settings).

---

## 9. Email & order tracking (new)

### Setting up real email (SMTP)
Edit `.env` with your SMTP provider's details:
```
SMTP_HOST=smtp.gmail.com        # or your provider's SMTP relay host
SMTP_PORT=587
SMTP_SECURE=false               # true only if using port 465
SMTP_USER=you@example.com
SMTP_PASS=your-app-password     # Gmail: use an "App Password", not your login password
SMTP_FROM="Veylo" <no-reply@veylo.example>
ADMIN_NOTIFY_EMAIL=admin@veylo.example   # where "store change" emails go
APP_URL=http://localhost:3000            # used to build links inside emails
```
**If SMTP isn't configured**, the app doesn't crash — every email is printed to the server console instead, so you can still develop and test locally without real credentials.

### What triggers an email
| Event | Recipient | Contains |
|---|---|---|
| "Forgot password" | The account owner (if it exists) | 6-digit reset code |
| Order placed | Customer | Items, total, tracking number, tracking link |
| Order placed | Admins (`ADMIN_NOTIFY_EMAIL`) | New-order alert |
| Order status changed (by staff/manager/admin, or self-cancelled) | Customer | New status + tracking number |
| **Any** admin/manager/staff action — product/category CRUD, stock update, order status/assignment, user created/role changed/activated/deactivated, review/comment moderation, coupon created/toggled/deleted, settings updated | `ADMIN_NOTIFY_EMAIL` | Who did what |

### Sign up
Registering logs the customer in immediately — there's no email verification step. (`User.isEmailVerified` still exists on the model, defaulting to `true`, in case you want to reintroduce a verification flow later.)

### Forgot / reset password flow
`/auth/forgot-password` → email a 6-digit code → `/auth/reset-password` (code + new password). For privacy, the "forgot password" page always shows the same confirmation message whether or not the email exists in the database.

### Order tracking (no login required)
`/orders/track` — enter a **tracking number + the email used at checkout** (both required, so a guessed tracking number alone can't expose someone else's order). Shows the same visual status timeline as the logged-in order page. Logged-in customers still see their tracking number on `/orders/:id` too.

---

## 10. Honest limitations of this email/tracking build
- Verification and reset codes are stored in plaintext on the `User` document (fine for a demo; a production system would typically hash these too, similar to passwords).
- There's no rate-limiting yet on login/resend/forgot-password — see the "Security" improvements below before going live.
- `ADMIN_NOTIFY_EMAIL` is a single address; there's no per-admin email preference/opt-out yet.

---

## 12. Image storage (Cloudinary) — for deployment

**Why this matters:** without it, product images are saved to `public/uploads` on the server's local disk. That's fine while developing on your own machine, but most free hosts (Render, Railway, Fly.io, etc.) wipe that folder on every restart or redeploy — so uploaded images silently disappear. Cloudinary stores them externally instead, so they persist forever regardless of deploys.

### Setup (free, no credit card needed)
1. Create a free account at [cloudinary.com](https://cloudinary.com).
2. On your Dashboard, copy the **Cloud name**, **API Key**, and **API Secret** shown under "Product Environment Credentials".
3. Add them to `.env`:
   ```
   CLOUDINARY_CLOUD_NAME=your-cloud-name
   CLOUDINARY_API_KEY=your-api-key
   CLOUDINARY_API_SECRET=your-api-secret
   ```
4. Restart the server. On startup you'll see nothing (silence = it's working). If these aren't set, you'll see a console warning and the app automatically falls back to local-disk storage — **it never crashes either way.**

### How it behaves
- **Configured:** new product images upload straight to Cloudinary (folder `veylo/products`), get auto-resized to a 1600×1600 max (keeps aspect ratio, just caps huge files), and the product stores the Cloudinary URL.
- **Not configured:** unchanged from before — images save to `public/uploads` and are served from `/uploads/...`.
- **Removing/replacing an image** (editing a product, or deleting a product entirely) deletes the old file from whichever backend is storing it — Cloudinary or local disk. Images added via the "Image URL" field (external links, e.g. seed data from Unsplash) are never touched, since the app doesn't own those files.

You can mix both: images already on local disk keep working even after you turn on Cloudinary — only new uploads go to Cloudinary from that point on.

### Migrating existing local images to Cloudinary
If you already had product images saved locally (in `public/uploads`) before setting up Cloudinary, run:
```bash
npm run migrate:cloudinary
```
This uploads every local product image to Cloudinary and updates the database records — safe to re-run, it only touches images still pointing at `/uploads/...`. The original local files are left in place (not deleted) so you can double-check everything looks right before removing them yourself.

---

## 14. Profile avatars

Every registered user gets an avatar in the navbar and on their profile page:
- **No photo uploaded (default):** a colored circle showing the first letter of their name — color is picked deterministically per-user (or the user can choose one, see below), so it's consistent across sessions.
- **Photo uploaded:** their uploaded picture instead.

### What the user can do (Account → My account → Profile photo)
- **Upload a photo** — goes through the same Cloudinary/local-disk logic as product images (its own `veylo/avatars` folder, capped to 600×600 and 3MB). The previous photo (if any) is deleted from storage automatically.
- **Remove photo** — reverts to the letter-avatar.
- **Pick a color** for the letter-avatar from a fixed palette of 10 colors — this also clears any uploaded photo, since a user is either using a photo or a colored initial, not both.

### Where this lives in the code
- `models/User.js` — `avatar` (URL string) and `avatarColor` (hex string) fields.
- `utils/avatar.js` — `avatarColorFor(user)` / `avatarInitial(user)`, exposed to every EJS view as `avatarColorFor` / `avatarInitial` (see `app.js`).
- `views/partials/avatar.ejs` — the reusable avatar component: `<%- include('partials/avatar', { user, size: 40 }) %>`.
- `config/upload.js` — refactored into a `createUploader()` factory so product images and avatars each get their own Cloudinary folder / local subfolder / size limits, while sharing the same `deleteUploadedImage()` cleanup logic.
- `routes/account.js` — `POST /account/profile/avatar`, `POST /account/profile/avatar-color`, `POST /account/profile/avatar/remove`.

---

## 16. Currency, Urdu language, exports & WhatsApp/SMS

### Currency (USD / PKR)
Set under **Dashboard → Settings → Currency**. The chosen symbol (`$` or `Rs`) is used everywhere prices appear — storefront, cart, checkout, order pages, dashboard stats, PDF reports, and WhatsApp/SMS messages. Settings are cached in memory for 60 seconds (`utils/settingsCache.js`) so this doesn't add a database query to every request; saving settings clears the cache immediately.

**Note:** this switches the *symbol*, not exchange rates — prices stored in the database are used as-is. If you want true multi-currency you'd add a conversion rate and convert at display time.

### Urdu language toggle
A language switch (`English` / `اردو`) sits in the top bar. The choice is stored in the session, and the page switches to right-to-left with the Noto Nastaliq Urdu font. Prices, numbers, and codes stay left-to-right inside RTL pages so they remain readable.

- Translations live in `i18n/en.json` and `i18n/ur.json`; `utils/i18n.js` looks up a key, falls back to English, then to the key itself, and supports `{placeholder}` substitution.
- Use in any view as `<%= t('nav.shop') %>` or `<%= t('nav.free_shipping', { amount: currencySymbol + '75' }) %>`.
- **Scope:** navigation, footer, account sidebar, auth pages, and the main action buttons are translated. Product names/descriptions come from the database and stay as entered; deeper dashboard screens are still English. Add a key to both JSON files and swap the hard-coded string for `t('your.key')` to extend coverage.

### CSV & PDF exports
- **Products → Export CSV** and **Orders → Export CSV** export every row matching the filters currently applied on screen (not just the visible page). Files are UTF-8 with a BOM so Excel opens them correctly, including `Rs` and non-Latin text.
- **Reports → Export PDF** generates a branded sales report (summary cards, top products, top categories, best customers) for the selected date range, built with `pdfkit` — no headless browser required.
- All three exports are recorded in the activity log and trigger the usual admin notification email.

### WhatsApp / SMS notifications (Twilio)
Customers get an order confirmation (items, total, tracking number, tracking link) and a message on every status change. WhatsApp is used when `TWILIO_WHATSAPP_FROM` is set, otherwise SMS via `TWILIO_SMS_FROM`.

Local numbers are converted to E.164 automatically using `DEFAULT_COUNTRY_CODE` (default `+92`), so `03001234567`, `0300-123 4567`, and `00923001234567` all become `+923001234567`.

Like email and Cloudinary, this degrades gracefully: with no Twilio credentials set, messages are printed to the server console and nothing breaks. See `.env.example` for setup, including Twilio's WhatsApp Sandbox for quick testing.

---

## 18. Dark mode, comparisons, recently viewed, zoom, SEO/PWA & AI assistant

### Dark mode
Toggle in the top bar (moon/sun icon), remembered per-session like the language switch — no flash-of-wrong-theme since the server renders the correct theme from the start. Built on the existing CSS custom-property design system (`--surface`, `--base`, `--border`, etc.) with a `[data-theme="dark"]` override block.

### Recently viewed products
Tracked server-side in the session (works for guests too, no client JS needed) — see `utils/recentlyViewed.js`. Shows on the product detail page, most-recently-viewed first, capped at 12, deduped.

### Product comparison
Tap "Compare" on any product card (up to 4 at once) — a floating bar appears, and **Compare** takes you to `/products/compare?ids=...`, a side-by-side table covering price, brand, category, rating, availability, and every spec listed on any of the compared products. Selection is stored in `localStorage` (a UI-only concern, not account data).

### Image zoom
Hover over a product's main photo for a cursor-following magnify effect; click to open a full-size lightbox. Falls back gracefully on touch devices (no hover) — tap just opens the lightbox.

### Frequently bought together
Shown under the Add-to-cart button: real co-purchase data when there's enough order history (`Order.aggregate` finds products most often bought alongside this one), falling back to same-category picks for newer products/stores so the section is never empty. Shoppers can uncheck items and add the rest to cart in one click.

### SEO
Every page renders `<meta name="description">`, Open Graph, and Twitter Card tags (`views/partials/head.ejs`) — product pages get their own description and image automatically. `/sitemap.xml` is generated live from the current catalog (home, product listing, every category, every active product); `robots.txt` points to it and blocks account/checkout/dashboard paths from being indexed.

### PWA
`manifest.json` + a basic service worker (`public/sw.js`, cache-first for static assets, network-first for pages) make the site installable on a phone's home screen. Branded icons are in `public/icons/`.

### AI shopping assistant
A chat bubble (bottom-right, every page) answers questions about products, shipping, and how to track an order, grounded in a live snapshot of your categories and popular products (`utils/aiAssistant.js`) so it doesn't invent products that don't exist. It deliberately has **no access to personal order/account data** — for anything account-specific it points the shopper to `/orders/track` or their account page, which keeps the integration simple and avoids handling PII in prompts.

Set `ANTHROPIC_API_KEY` in `.env` to enable it (get one at [console.anthropic.com](https://console.anthropic.com)). Without a key, the widget still opens and replies with a friendly "not set up yet" message rather than erroring. Basic session-based rate limiting (30 messages/hour) guards against runaway API usage.

---

## 19. Security hardening

- **Rate limiting** (`express-rate-limit`): login (10/15min), registration (8/hour), and every code-based flow — email verification, resend, forgot-password, reset-password (8/15min each). All are keyed by IP and flash a friendly message + redirect back, rather than a raw JSON error.
- **`helmet`**: sets the standard security headers (`X-Content-Type-Options`, `X-Frame-Options`, HSTS, hides `X-Powered-By`, etc). Content-Security-Policy is deliberately left off — the app uses inline `<script>` blocks and `onclick=""` handlers throughout the views, and a default CSP would silently break them. `crossOriginEmbedderPolicy` is also disabled so Google Fonts/Bootstrap/FontAwesome CDNs and Cloudinary images keep loading.
- **`express-mongo-sanitize`**: strips any `$`-prefixed or dotted keys from `req.body`/`query`/`params`, blocking the classic NoSQL-injection trick (e.g. `email[$ne]=null` to bypass a login query).
- **Automated tests** (`test/utils.test.js`, Node's built-in test runner — no extra dependency): covers currency formatting, slugify, ID generators, CSV escaping, recently-viewed logic, phone normalisation, avatar color/initial logic, and i18n fallback behaviour. Run with `npm test`.

**Still worth adding before a real production launch:** a global rate limiter as defense-in-depth, CSRF tokens on state-changing forms, and hashing the email-verification/password-reset codes at rest (currently plaintext on the `User` document, same as noted in section 9).

---

## 20. Premium admin dashboard, comparison charts & professional print reports

### Role-based dashboard design
The admin dashboard (`/admin`) got a full redesign: a welcome header with the date, four stat cards with colored icon badges and week-over-week trend arrows (revenue, orders, customers — computed by comparing this week's data to the prior week), a Chart.js line chart for the 14-day sales trend, a donut chart for orders-by-status with a legend, a **new inventory-levels bar chart** (stock summed by category — answers "what needs restocking, and where"), top-selling products, recent orders, a Quick Actions panel, a live Recent Activity feed (pulled from the same activity log used for admin-change emails), and a Sales Summary (today/week/month/last month).

**Manager and staff dashboards are intentionally simpler** (as asked) — they keep the original stat-card + bar-chart layout, no Chart.js, no quick-actions/activity panels. Both versions are driven by the same route and data (`routes/dashboard.js`), branching purely on `dashboardRole` in `views/admin/dashboard.ejs` — nothing was duplicated into a separate file.

### Professional print reports
The **Reports** page (`/admin/reports`) now prints properly instead of dumping the whole dashboard chrome onto paper:
- A letterhead (store name, "Sales & Reports", generated timestamp, selected date range) appears **only when printing**.
- The sidebar, topbar, filter buttons, and chat widget are hidden via `@media print`.
- Panels/tables print as plain bordered blocks (no drop shadows wasting ink) and avoid breaking across a page mid-table where possible.

This is on top of the already-existing PDF export (`Export PDF` button, `utils/pdf-report.js`) — so there are now two professional output options: **Print** (uses the browser's print dialog, good for a quick physical copy) and **Export PDF** (a branded, downloadable file, good for sharing/archiving).

---

## 21. Common commands

```bash
npm install       # install dependencies
npm run seed       # wipe & reseed the database with demo data
npm run dev         # start with nodemon (auto-restart on file changes)
npm start            # start normally
```
