const mongoose = require('mongoose');

/** Hides the username:password portion of a connection string before it ever hits a log or terminal. */
function redact(uri) {
  return uri.replace(/\/\/[^@/]+@/, '//<redacted>@');
}

const IS_SERVERLESS = !!process.env.VERCEL;
// Locally we retry a few times (helps with flaky mongodb+srv DNS on some ISPs).
// On Vercel a request must answer quickly, so we try once and fail fast instead.
const MAX_RETRIES = IS_SERVERLESS ? 1 : 5;
const RETRY_DELAY_MS = 3000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function attemptConnect(attempt = 1) {
  const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/veylo';
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: IS_SERVERLESS ? 8000 : 30000 });
    console.log(`[db] connected -> ${redact(uri)}`);
  } catch (err) {
    console.error(`[db] connection attempt ${attempt}/${MAX_RETRIES} failed:`, err.message);
    if (attempt < MAX_RETRIES) {
      console.log(`[db] retrying in ${RETRY_DELAY_MS / 1000}s...`);
      await sleep(RETRY_DELAY_MS);
      return attemptConnect(attempt + 1);
    }
    err.message =
      `Could not connect to MongoDB (${err.message}). Check that MONGO_URI is correct, the cluster is running, ` +
      'and (MongoDB Atlas -> Network Access) the IP allow-list permits the server — on Vercel use 0.0.0.0/0.';
    throw err;
  }
}

// One shared connection promise, reused across requests. On Vercel a warm function instance
// keeps the connection alive between requests; a cold start simply opens a new one.
let connecting = null;

/**
 * Resolves once MongoDB is connected. Safe to call on every request — it returns immediately
 * when already connected. Rejects (instead of killing the process) if it can't connect.
 */
function connectDB() {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  if (!connecting) {
    connecting = attemptConnect().catch((err) => {
      connecting = null; // allow a later request to try again
      throw err;
    });
  }
  return connecting;
}

module.exports = connectDB;
