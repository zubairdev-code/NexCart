// Local / traditional-hosting entry point:  npm start   or   npm run dev
// (On Vercel this file is not used — see /api/index.js + /vercel.json cron config.)
const app = require('./app');
const connectDB = require('./config/db');
const { runScheduledJobs } = require('./utils/reminders');
const { applyScheduledSales } = require('./utils/sales');

const PORT = process.env.PORT || 3000;

connectDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`[server] Veylo running at http://localhost:${PORT}`);
    });

    // Same daily jobs Vercel Cron triggers via GET /cron/daily in production — run them on a
    // timer here instead, since a local/traditional server has no external cron by default.
    const DAY_MS = 24 * 60 * 60 * 1000;
    setInterval(() => {
      runScheduledJobs()
        .then((r) => console.log('[cron] daily jobs done:', r))
        .catch((e) => console.error('[cron] daily jobs failed:', e.message));
    }, DAY_MS);

    // Scheduled sales need to flip on/off even on pages that don't get much traffic.
    setInterval(() => {
      applyScheduledSales(true).catch((e) => console.error('[sales] scheduled check failed:', e.message));
    }, 5 * 60 * 1000);
  })
  .catch((err) => {
    console.error('\n[db] ' + err.message + '\n');
    process.exit(1);
  });
