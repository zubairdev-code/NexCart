const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');

// Polled every ~20s by the dashboard (public/js/main.js) so new notifications appear as a
// toast + bell badge without a page refresh. Polling (not websockets/SSE) because it also
// works on serverless hosting like Vercel.
router.get('/poll', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not logged in' });
  try {
    const after = new Date(req.query.after);
    const [unread, fresh] = await Promise.all([
      Notification.countDocuments({ recipient: req.user._id, isRead: false }),
      isNaN(after.getTime())
        ? []
        : Notification.find({ recipient: req.user._id, createdAt: { $gt: after } }).sort({ createdAt: 1 }).limit(5).lean()
    ]);
    res.json({
      unread,
      now: new Date().toISOString(),
      items: fresh.map((n) => ({ id: n._id, message: n.message, link: n.link, createdAt: n.createdAt }))
    });
  } catch (err) {
    res.status(500).json({ error: 'poll failed' });
  }
});

module.exports = router;
