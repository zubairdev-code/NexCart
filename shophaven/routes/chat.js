const express = require('express');
const router = express.Router();
const { chat } = require('../utils/aiAssistant');
const { getCachedSettings, currencySymbolFor } = require('../utils/settingsCache');

const RATE_LIMIT_MAX = 30; // messages per session per window
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

function isRateLimited(req) {
  const now = Date.now();
  if (!req.session.chatRate || now - req.session.chatRate.windowStart > RATE_LIMIT_WINDOW_MS) {
    req.session.chatRate = { windowStart: now, count: 0 };
  }
  req.session.chatRate.count += 1;
  return req.session.chatRate.count > RATE_LIMIT_MAX;
}

router.post('/message', async (req, res) => {
  try {
    if (isRateLimited(req)) {
      return res.status(429).json({ reply: "You've sent a lot of messages — please wait a bit before trying again." });
    }

    const message = (req.body.message || '').trim();
    if (!message) return res.status(400).json({ reply: 'Please type a message first.' });

    const history = Array.isArray(req.body.history) ? req.body.history : [];
    const settings = await getCachedSettings();
    const currencySymbol = currencySymbolFor(settings.currency);

    const result = await chat({ message, history, settings, currencySymbol });
    res.json(result);
  } catch (err) {
    console.error('[chat route] error:', err.message);
    res.status(500).json({ reply: 'Something went wrong on our end. Please try again shortly.' });
  }
});

module.exports = router;
