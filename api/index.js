// Vercel serverless entry point. Every request is rewritten here (see vercel.json)
// and handled by the same Express app used locally.
module.exports = require('../backend/app');
