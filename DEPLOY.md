# Deploying Veylo to Vercel

## Project layout
```
veylo-ecommerce/
├── api/index.js        # Vercel entry point (loads the Express app)
├── backend/            # Express server, models, routes, utils, seed
├── frontend/           # views/ (EJS templates) + public/ (CSS, JS, images)
├── vercel.json
└── package.json
```
Run locally from the project root: `npm install`, copy `.env.example` to `.env`, then `npm run dev`.

## Before you deploy
1. **MongoDB Atlas** — in *Network Access* add `0.0.0.0/0` (Vercel has no fixed IP).
2. **Cloudinary is required** for product/avatar uploads (Vercel's disk is read-only). Set the 3 `CLOUDINARY_*` variables.
3. Never commit `.env`. If it was ever shared or uploaded anywhere, rotate the MongoDB password, SMTP password, Cloudinary secret and Gemini key.

## Deploy
1. Push the project to GitHub (`.gitignore` already excludes `.env` and `node_modules`).
2. Vercel -> **Add New Project** -> import the repo. Leave Framework Preset as **Other**; no build command is needed.
3. Add these **Environment Variables** (Project -> Settings -> Environment Variables):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGO_URI` | your Atlas connection string |
| `SESSION_SECRET` | a long random string |
| `APP_URL` | `https://<your-project>.vercel.app` (update if you add a custom domain) |
| `STORE_NAME`, `STORE_EMAIL`, `STORE_PHONE`, `STORE_ADDRESS` | as in `.env.example` |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | from Cloudinary |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `ADMIN_NOTIFY_EMAIL` | your email provider |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | optional (AI assistant) |
| `CRON_SECRET` | any long random string — required for the daily cron job (interview reminders, abandoned-cart emails, scheduled sales) |
| `TIMEZONE` | e.g. `Asia/Karachi` — used to format dates in emails/dashboards |
| `TWILIO_*`, `DEFAULT_COUNTRY_CODE` | optional (WhatsApp/SMS) |

4. Click **Deploy**.
5. **Seed demo data (optional)** — run from your own computer with the Atlas URI in `.env`: `npm run seed`. Warning: the seed script *deletes* existing users, products, orders etc. first — never run it against real data.

## Things that behave differently on Vercel
- **Uploads:** max ~4 MB per request (Vercel limit is 4.5 MB). Product images go to Cloudinary; job-application CVs (PDF/DOC/DOCX, 4 MB) are stored inside MongoDB and only downloadable by admin/manager.
- **Old local images:** the images already in `frontend/public/uploads` are deployed with the app so existing products keep working. New uploads go to Cloudinary.
- **Caches & rate limits are per instance:** the settings/hiring caches (30-60 s) and login/apply rate limits live in memory of each serverless instance, so a change can take up to a minute to appear everywhere and limits are approximate.
- **First request after idle** can be slower (cold start + DB connection).
