// Store timezone helpers. Vercel servers run in UTC, but the shop's staff/customers are local,
// so anything shown in emails/pages (interviews, shifts, attendance) is formatted in TIMEZONE.
const TZ = () => process.env.TIMEZONE || 'Asia/Karachi';

function fmtDateTime(d) {
  if (!d) return '';
  return new Date(d).toLocaleString('en-GB', { timeZone: TZ(), dateStyle: 'medium', timeStyle: 'short' });
}
function fmtTime(d) {
  if (!d) return '';
  return new Date(d).toLocaleTimeString('en-GB', { timeZone: TZ(), hour: '2-digit', minute: '2-digit' });
}
/** 'YYYY-MM-DD' for the given moment, in the store timezone. */
function dateStr(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ() }).format(new Date(d));
}
/** Minutes since midnight (store timezone) for the given moment. */
function minutesOfDay(d) {
  const [h, m] = fmtTime(d).split(':').map(Number);
  return h * 60 + m;
}
function hhmmToMinutes(s) {
  const [h, m] = String(s || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}
/**
 * Parses a <input type="datetime-local"> value ("YYYY-MM-DDTHH:mm", no timezone) using the
 * browser's own offset (JS getTimezoneOffset(), sent as a hidden field) so a time typed in
 * Pakistan isn't misread as UTC on the server.
 */
function parseLocalInput(value, tzOffsetMinutes) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || '');
  if (!m) return null;
  const off = parseInt(tzOffsetMinutes, 10);
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + (isNaN(off) ? 0 : off) * 60000;
  return new Date(utc);
}

module.exports = { TZ, fmtDateTime, fmtTime, dateStr, minutesOfDay, hhmmToMinutes, parseLocalInput };
