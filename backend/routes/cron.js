const express = require('express');
const router = express.Router();
const { runScheduledJobs } = require('../utils/reminders');
const { applyScheduledSales } = require('../utils/sales');

// Called once a day by Vercel Cron (see vercel.json) — Vercel sends "Authorization: Bearer $CRON_SECRET".
// Locally, backend/server.js runs the same jobs on a timer instead.
router.get('/daily', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).json({ error: 'CRON_SECRET is not set' });
  if (req.get('authorization') !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  try {
    await applyScheduledSales(true);
    res.json({ ok: true, ...(await runScheduledJobs()) });
  } catch (err) {
    console.error('[cron]', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
