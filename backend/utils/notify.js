const { money } = require('./helpers');
const { getCachedSettings } = require('./settingsCache');

// Store name is read from the admin-configured Settings document (cached, 60s TTL)
// so a rename in Dashboard → Settings shows up in WhatsApp/SMS messages almost
// immediately. .env / 'Veylo' is only the fallback used if settings can't be read.
async function STORE_NAME() {
  try {
    const settings = await getCachedSettings();
    return settings.storeName || process.env.STORE_NAME || 'Veylo';
  } catch (e) {
    return process.env.STORE_NAME || 'Veylo';
  }
}
const APP_URL = () => process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;

let cachedClient = null;
let loggedMissingConfig = false;

const isConfigured = () =>
  !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_WHATSAPP_FROM || process.env.TWILIO_SMS_FROM));

function getClient() {
  if (cachedClient) return cachedClient;
  if (!isConfigured()) {
    if (!loggedMissingConfig) {
      console.warn(
        '[notify] Twilio not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_WHATSAPP_FROM or TWILIO_SMS_FROM missing) — ' +
        'WhatsApp/SMS messages will be printed to the console instead of sent. See .env.example.'
      );
      loggedMissingConfig = true;
    }
    return null;
  }
  const twilio = require('twilio');
  cachedClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
  return cachedClient;
}

/**
 * Normalises a local Pakistani number into E.164 (+92...) so Twilio accepts it.
 * Already-international numbers (starting with +) are passed through untouched.
 *   03001234567  -> +923001234567
 *   00923001234567 -> +923001234567
 *   3001234567   -> +923001234567
 */
function normalisePhone(raw, defaultCountryCode = process.env.DEFAULT_COUNTRY_CODE || '+92') {
  if (!raw) return null;
  let p = String(raw).replace(/[\s()-]/g, '');
  if (p.startsWith('+')) return p;
  if (p.startsWith('00')) return '+' + p.slice(2);
  if (p.startsWith('0')) return defaultCountryCode + p.slice(1);
  if (p.length >= 10) return defaultCountryCode + p;
  return null;
}

/**
 * Sends a message over WhatsApp (preferred) or SMS. Never throws — logs and resolves,
 * so a failed notification can't break checkout or an order status update.
 * @param {string} to           Recipient phone (any local or E.164 format)
 * @param {string} body         Message text
 * @param {'whatsapp'|'sms'} [channel]  Defaults to whatsapp when a WhatsApp sender is configured.
 */
async function sendMessage(to, body, channel) {
  const phone = normalisePhone(to);
  if (!phone) return { sent: false, reason: 'no-valid-phone' };

  const preferWhatsApp = channel ? channel === 'whatsapp' : !!process.env.TWILIO_WHATSAPP_FROM;
  const from = preferWhatsApp ? process.env.TWILIO_WHATSAPP_FROM : process.env.TWILIO_SMS_FROM;
  const client = getClient();

  if (!client || !from) {
    console.log(`\n[notify] (DEV MODE — no Twilio config) Would send ${preferWhatsApp ? 'WhatsApp' : 'SMS'} to ${phone}:\n---\n${body}\n---\n`);
    return { sent: false, reason: 'no-twilio-config' };
  }

  try {
    const msg = await client.messages.create({
      from: preferWhatsApp ? `whatsapp:${from.replace('whatsapp:', '')}` : from,
      to: preferWhatsApp ? `whatsapp:${phone}` : phone,
      body
    });
    return { sent: true, sid: msg.sid };
  } catch (err) {
    console.error('[notify] Failed to send message:', err.message);
    return { sent: false, reason: err.message };
  }
}

/* ------------------------------ MESSAGE BUILDERS ------------------------------ */

async function orderConfirmationText(order, currencySymbol = '$') {
  const itemLines = order.items
    .slice(0, 5)
    .map((i) => `• ${i.name} x${i.quantity} — ${currencySymbol}${money(i.lineTotal)}`)
    .join('\n');
  const more = order.items.length > 5 ? `\n…and ${order.items.length - 5} more item(s)` : '';
  const storeName = await STORE_NAME();

  return (
    `${storeName} — Order confirmed ✅\n\n` +
    `Order: ${order.orderNumber}\n` +
    `Tracking #: ${order.trackingNumber}\n\n` +
    `${itemLines}${more}\n\n` +
    `Total: ${currencySymbol}${money(order.total)}\n` +
    `Payment: ${order.paymentMethod === 'cod' ? 'Cash on delivery' : 'Card (paid)'}\n\n` +
    `Track your order:\n${APP_URL()}/orders/track?trackingNumber=${encodeURIComponent(order.trackingNumber)}\n\n` +
    `Thank you for shopping with us!`
  );
}

async function orderStatusText(order) {
  const pretty = order.status.replace(/_/g, ' ');
  const storeName = await STORE_NAME();
  return (
    `${storeName} — Order update\n\n` +
    `Order ${order.orderNumber} is now: ${pretty.toUpperCase()}\n` +
    `Tracking #: ${order.trackingNumber}\n\n` +
    `Track it here:\n${APP_URL()}/orders/track?trackingNumber=${encodeURIComponent(order.trackingNumber)}`
  );
}

/** Fire-and-forget order confirmation over WhatsApp/SMS. */
async function sendOrderConfirmationMessage(order, currencySymbol) {
  const phone = order.shippingAddress && order.shippingAddress.phone;
  return sendMessage(phone, await orderConfirmationText(order, currencySymbol));
}

/** Fire-and-forget status-change notification over WhatsApp/SMS. */
async function sendOrderStatusMessage(order) {
  const phone = order.shippingAddress && order.shippingAddress.phone;
  return sendMessage(phone, await orderStatusText(order));
}

module.exports = {
  sendMessage,
  sendOrderConfirmationMessage,
  sendOrderStatusMessage,
  normalisePhone,
  orderConfirmationText,
  orderStatusText,
  isConfigured
};
