const nodemailer = require('nodemailer');
const { money } = require('./helpers');
const { getCachedSettings } = require('./settingsCache');

// Store name is read from the admin-configured Settings document (cached, 60s TTL)
// so a rename in Dashboard → Settings shows up in outgoing emails almost immediately,
// instead of requiring an env-var edit + server restart. .env / 'Veylo' is only the
// fallback used if the settings document can't be read.
async function STORE_NAME() {
  try {
    const settings = await getCachedSettings();
    return settings.storeName || process.env.STORE_NAME || 'Veylo';
  } catch (e) {
    return process.env.STORE_NAME || 'Veylo';
  }
}
const APP_URL = () => process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
const FROM_ADDRESS = (storeName) => process.env.SMTP_FROM || `"${storeName}" <no-reply@veylo.example>`;
const ADMIN_NOTIFY_EMAIL = () => process.env.ADMIN_NOTIFY_EMAIL || process.env.STORE_EMAIL || '';

let cachedTransporter = null;
let loggedMissingConfig = false;

/**
 * Builds (and caches) the nodemailer transporter from env vars.
 * Returns null if SMTP isn't configured — callers must handle that
 * by falling back to a console log so the app never crashes because
 * email isn't set up yet (e.g. in local dev).
 */
function getTransporter() {
  if (cachedTransporter) return cachedTransporter;

  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    if (!loggedMissingConfig) {
      console.warn(
        '[mailer] SMTP_HOST/SMTP_USER/SMTP_PASS not set in .env — emails will be printed to the console instead of actually sent. See .env.example.'
      );
      loggedMissingConfig = true;
    }
    return null;
  }

  cachedTransporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: parseInt(SMTP_PORT, 10) || 587,
    secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true', // true for port 465, false for 587/25
    auth: { user: SMTP_USER, pass: SMTP_PASS }
  });
  return cachedTransporter;
}

/**
 * Sends an email. Never throws to the caller — logs and resolves instead,
 * so a broken/missing SMTP config never breaks signup, checkout, etc.
 */
async function sendMail({ to, subject, html, text }) {
  if (!to) return { sent: false, reason: 'no-recipient' };
  const transporter = getTransporter();

  if (!transporter) {
    console.log(`\n[mailer] (DEV MODE — no SMTP configured) Would send email:\n  To: ${to}\n  Subject: ${subject}\n  ---\n${text || html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n  ---\n`);
    return { sent: false, reason: 'no-smtp-config' };
  }

  try {
    const storeName = await STORE_NAME();
    const info = await transporter.sendMail({
      from: FROM_ADDRESS(storeName),
      to,
      subject,
      html,
      text: text || html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    });
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    console.error('[mailer] Failed to send email:', err.message);
    return { sent: false, reason: err.message };
  }
}

/* ------------------------------- LAYOUT -------------------------------- */

function layout(storeName, bodyHtml, { preheader = '' } = {}) {
  return `
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4f7;padding:32px 0;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e9f0;">
        <tr><td style="background:#0f172a;padding:22px 32px;">
          <span style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:.5px;">${storeName}</span>
        </td></tr>
        <tr><td style="padding:32px;color:#1f2937;font-size:15px;line-height:1.6;">
          ${bodyHtml}
        </td></tr>
        <tr><td style="padding:20px 32px;background:#f8fafc;border-top:1px solid #e5e9f0;color:#94a3b8;font-size:12px;">
          This is an automated message from ${storeName}. If you didn't expect this email, you can safely ignore it.
        </td></tr>
      </table>
    </td></tr>
  </table>`;
}

function codeBlock(code) {
  return `<div style="margin:24px 0;text-align:center;">
    <span style="display:inline-block;font-size:32px;font-weight:700;letter-spacing:8px;background:#0f172a;color:#ffffff;padding:14px 26px;border-radius:8px;">${code}</span>
  </div>`;
}

function button(label, url) {
  return `<div style="margin:24px 0;text-align:center;">
    <a href="${url}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:600;font-size:14px;">${label}</a>
  </div>`;
}

/* ---------------------------- EMAIL SENDERS ----------------------------- */

async function sendVerificationEmail(user, code) {
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Verify your email</h2>
     <p>Hi ${user.name.split(' ')[0]}, welcome to ${storeName}! Use the code below to verify your email address and activate your account.</p>
     ${codeBlock(code)}
     <p style="color:#64748b;font-size:13px;">This code expires in 15 minutes. If you didn't create an account, you can ignore this email.</p>`,
    { preheader: `Your verification code is ${code}` }
  );
  return sendMail({ to: user.email, subject: `Your ${storeName} verification code: ${code}`, html });
}

async function sendPasswordResetEmail(user, code) {
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Reset your password</h2>
     <p>Hi ${user.name.split(' ')[0]}, we received a request to reset your ${storeName} password. Use the code below to continue.</p>
     ${codeBlock(code)}
     <p style="color:#64748b;font-size:13px;">This code expires in 15 minutes. If you didn't request this, you can safely ignore this email — your password will not be changed.</p>`,
    { preheader: `Your password reset code is ${code}` }
  );
  return sendMail({ to: user.email, subject: `Reset your ${storeName} password: ${code}`, html });
}

async function sendOrderConfirmationEmail(order) {
  const itemsHtml = order.items
    .map(
      (i) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #eef1f5;">${i.name}${i.color ? ` · ${i.color}` : ''}${i.size ? ` · ${i.size}` : ''} × ${i.quantity}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eef1f5;text-align:right;">$${money(i.lineTotal)}</td>
      </tr>`
    )
    .join('');

  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Thanks for your order, ${order.shippingAddress.fullName.split(' ')[0]}!</h2>
     <p>Your order <strong>${order.orderNumber}</strong> has been placed successfully.</p>
     <table role="presentation" width="100%" style="margin:20px 0;border-collapse:collapse;font-size:14px;">
       ${itemsHtml}
       <tr><td style="padding:10px 0 0;font-weight:700;">Total</td><td style="padding:10px 0 0;text-align:right;font-weight:700;">$${money(order.total)}</td></tr>
     </table>
     <p style="margin:0 0 4px;"><strong>Tracking number:</strong> ${order.trackingNumber}</p>
     <p style="margin:0 0 4px;"><strong>Payment method:</strong> ${order.paymentMethod === 'cod' ? 'Cash on delivery' : 'Card (paid)'}</p>
     <p style="margin:0 0 16px;"><strong>Shipping to:</strong> ${order.shippingAddress.street}, ${order.shippingAddress.city}, ${order.shippingAddress.country}</p>
     ${button('Track your order', `${APP_URL()}/orders/track?trackingNumber=${encodeURIComponent(order.trackingNumber)}`)}`,
    { preheader: `Order ${order.orderNumber} confirmed — tracking #${order.trackingNumber}` }
  );
  return sendMail({ to: order.shippingAddress.email, subject: `Order confirmed — ${order.orderNumber}`, html });
}

async function sendOrderStatusEmail(order) {
  const prettyStatus = order.status.replace(/_/g, ' ');
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Order update</h2>
     <p>Your order <strong>${order.orderNumber}</strong> is now: <strong style="text-transform:capitalize;">${prettyStatus}</strong></p>
     <p style="margin:0 0 4px;"><strong>Tracking number:</strong> ${order.trackingNumber}</p>
     ${button('Track your order', `${APP_URL()}/orders/track?trackingNumber=${encodeURIComponent(order.trackingNumber)}`)}`,
    { preheader: `Order ${order.orderNumber} is now ${prettyStatus}` }
  );
  return sendMail({ to: order.shippingAddress.email, subject: `Order ${order.orderNumber} — ${prettyStatus}`, html });
}

async function sendAdminChangeNotification({ actorName, actorRole, action, details }) {
  const to = ADMIN_NOTIFY_EMAIL();
  if (!to) return { sent: false, reason: 'no-admin-email-configured' };
  const prettyAction = action.replace(/_/g, ' ');
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Store change notification</h2>
     <p><strong>${actorName}</strong> (${actorRole}) performed: <strong style="text-transform:capitalize;">${prettyAction}</strong></p>
     ${details ? `<p style="color:#334155;background:#f8fafc;padding:12px 14px;border-radius:8px;">${details}</p>` : ''}
     <p style="color:#64748b;font-size:13px;">Sent automatically because a change was made in the ${storeName} dashboard.</p>`,
    { preheader: `${actorName} — ${prettyAction}` }
  );
  return sendMail({ to, subject: `[${storeName}] ${prettyAction} — by ${actorName}`, html });
}

async function sendJobApplicationNotification(application) {
  const to = ADMIN_NOTIFY_EMAIL();
  if (!to) return { sent: false, reason: 'no-admin-email-configured' };
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">New job application</h2>
     <p><strong>${esc(application.name)}</strong> applied${application.position ? ` for <strong>${esc(application.position)}</strong>` : ''}.</p>
     <p style="margin:0 0 4px;"><strong>Email:</strong> ${esc(application.email)}</p>
     <p style="margin:0 0 16px;"><strong>Phone:</strong> ${esc(application.phone)}</p>
     ${button('Review application', `${APP_URL()}/admin/hiring/applications/${application._id}`)}`,
    { preheader: `${application.name} applied for ${application.position || 'a position'}` }
  );
  return sendMail({ to, subject: `[${storeName}] New job application — ${application.name}`, html });
}

/** Escapes text that came from a user before it goes into an HTML email. */
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------- Hiring: applicant / new staff emails ------------- */

async function sendApplicationStatusEmail(application) {
  const messages = {
    shortlisted: ['You have been shortlisted', 'Good news — your application has been shortlisted. We will contact you soon about the next steps.'],
    hired: ['Congratulations, you are selected!', 'We are happy to let you know that you have been selected. Our team will contact you with the joining details.'],
    rejected: ['Update on your application', 'Thank you for your interest and for the time you put into applying. After careful review we will not be moving forward with your application this time. We wish you all the best.']
  };
  const m = messages[application.status];
  if (!m || !application.email) return { sent: false, reason: 'no-template' };
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">${m[0]}</h2>
     <p>Hi ${esc(application.name)},</p>
     <p>${m[1]}</p>
     ${application.position ? `<p style="margin:0;"><strong>Position:</strong> ${esc(application.position)}</p>` : ''}`,
    { preheader: m[0] }
  );
  return sendMail({ to: application.email, subject: `[${storeName}] ${m[0]}`, html });
}

async function sendInterviewEmail(application, { reminder = false } = {}) {
  if (!application.email || !application.interviewAt) return { sent: false };
  const { fmtDateTime } = require('./time');
  const storeName = await STORE_NAME();
  const modes = { onsite: 'On-site', phone: 'Phone call', video: 'Video call' };
  const title = reminder ? 'Interview reminder' : 'Interview scheduled';
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">${title}</h2>
     <p>Hi ${esc(application.name)},</p>
     <p>${reminder ? 'This is a reminder about your upcoming interview' : 'Your interview has been scheduled'}${application.position ? ` for <strong>${esc(application.position)}</strong>` : ''}.</p>
     <p style="margin:0 0 4px;"><strong>When:</strong> ${esc(fmtDateTime(application.interviewAt))}</p>
     <p style="margin:0 0 4px;"><strong>Type:</strong> ${modes[application.interviewMode] || 'On-site'}</p>
     ${application.interviewLocation ? `<p style="margin:0 0 4px;"><strong>Where / link:</strong> ${esc(application.interviewLocation)}</p>` : ''}
     ${application.interviewNote ? `<p style="margin:12px 0 0;">${esc(application.interviewNote)}</p>` : ''}`,
    { preheader: `${title}: ${fmtDateTime(application.interviewAt)}` }
  );
  return sendMail({ to: application.email, subject: `[${storeName}] ${title}`, html });
}

async function sendStaffAccountEmail(user, tempPassword) {
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Your staff account is ready</h2>
     <p>Hi ${esc(user.name)}, welcome to the team! Use these details to log in:</p>
     <p style="margin:0 0 4px;"><strong>Email:</strong> ${esc(user.email)}</p>
     <p style="margin:0 0 16px;"><strong>Temporary password:</strong> ${esc(tempPassword)}</p>
     <p>You will be asked to choose your own password the first time you log in.</p>
     ${button('Log in', `${APP_URL()}/auth/login`)}`,
    { preheader: 'Your staff login details' }
  );
  return sendMail({ to: user.email, subject: `[${storeName}] Your staff account`, html });
}

/* ------------- Customers: abandoned cart, back in stock, returns ------------- */

async function sendAbandonedCartEmail(user, items, currencySymbol = '$') {
  const storeName = await STORE_NAME();
  const rows = items
    .slice(0, 5)
    .map((i) => `<li>${esc(i.name)} × ${i.quantity} — ${currencySymbol}${(i.price * i.quantity).toFixed(2)}</li>`)
    .join('');
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">You left something in your cart</h2>
     <p>Hi ${esc(user.name.split(' ')[0])}, your items are still waiting for you:</p>
     <ul style="padding-left:20px;">${rows}</ul>
     ${button('Complete your order', `${APP_URL()}/cart`)}`,
    { preheader: 'Your cart is waiting' }
  );
  return sendMail({ to: user.email, subject: `[${storeName}] Your cart is waiting`, html });
}

async function sendBackInStockEmail(email, product) {
  const storeName = await STORE_NAME();
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Good news — it's back in stock</h2>
     <p><strong>${esc(product.name)}</strong> is available again. Stock can go quickly, so grab it while you can.</p>
     ${button('View product', `${APP_URL()}/products/${product.slug}`)}`,
    { preheader: `${product.name} is back in stock` }
  );
  return sendMail({ to: email, subject: `[${storeName}] ${product.name} is back in stock`, html });
}

async function sendReturnStatusEmail(returnRequest, order) {
  const email = order.shippingAddress && order.shippingAddress.email;
  if (!email) return { sent: false };
  const storeName = await STORE_NAME();
  const labels = { requested: 'received', approved: 'approved', rejected: 'declined', refunded: 'refunded' };
  const html = layout(
    storeName,
    `<h2 style="margin:0 0 8px;">Return request ${labels[returnRequest.status] || returnRequest.status}</h2>
     <p>Your return request for order <strong>${esc(order.orderNumber)}</strong> was ${labels[returnRequest.status] || returnRequest.status}.</p>
     ${returnRequest.status === 'refunded' ? `<p><strong>Refund amount:</strong> ${returnRequest.refundAmount}</p>` : ''}
     ${returnRequest.adminNote ? `<p>${esc(returnRequest.adminNote)}</p>` : ''}
     ${button('View order', `${APP_URL()}/orders/${order._id}`)}`,
    { preheader: `Return ${labels[returnRequest.status] || returnRequest.status}` }
  );
  return sendMail({ to: email, subject: `[${storeName}] Return request ${labels[returnRequest.status] || returnRequest.status}`, html });
}

function generateCode() {
  return String(Math.floor(100000 + Math.random() * 900000)); // 6-digit code
}

module.exports = {
  sendMail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendOrderConfirmationEmail,
  sendOrderStatusEmail,
  sendAdminChangeNotification,
  sendJobApplicationNotification,
  sendApplicationStatusEmail,
  sendInterviewEmail,
  sendStaffAccountEmail,
  sendAbandonedCartEmail,
  sendBackInStockEmail,
  sendReturnStatusEmail,
  generateCode
};
