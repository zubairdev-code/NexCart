const mongoose = require('mongoose');

/** Hides the username:password portion of a connection string before it ever hits a log or terminal. */
function redact(uri) {
  return uri.replace(/\/\/[^@/]+@/, '//<redacted>@');
}

const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 3000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Connects to MongoDB, retrying a few times with a short delay before giving up.
 * This specifically helps with transient "querySrv ETIMEOUT ..." errors that some
 * ISPs/networks produce intermittently when resolving mongodb+srv:// DNS records —
 * the same URI often succeeds a few seconds later without any change needed.
 */
async function connectDB(attempt = 1) {
  const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/veylo';
  try {
    await mongoose.connect(uri);
    console.log(`[db] connected -> ${redact(uri)}`);
  } catch (err) {
    console.error(`[db] connection attempt ${attempt}/${MAX_RETRIES} failed:`, err.message);

    if (attempt < MAX_RETRIES) {
      console.log(`[db] retrying in ${RETRY_DELAY_MS / 1000}s...`);
      await sleep(RETRY_DELAY_MS);
      return connectDB(attempt + 1);
    }

    console.error(
      '\n[db] Giving up after multiple attempts. This is almost always a network/DNS issue, not a code bug — especially if the same MONGO_URI worked moments ago (e.g. via "npm run seed"). Things to check:\n' +
      '  1. Your internet connection is active.\n' +
      '  2. Try switching your DNS to 8.8.8.8 / 1.1.1.1 (some ISPs fail to resolve mongodb+srv:// SRV records).\n' +
      '  3. Temporarily disable any VPN/proxy/firewall and retry.\n' +
      '  4. Confirm the cluster is running (not paused) in MongoDB Atlas, and your current IP is allow-listed under Network Access.\n' +
      '  5. As a fallback, get a non-SRV ("standard") connection string from Atlas -> Connect -> Drivers, which avoids the SRV DNS lookup entirely.\n'
    );
    process.exit(1);
  }
}

module.exports = connectDB;
