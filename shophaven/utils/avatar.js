// A curated palette of pleasant, readable-with-white-text colors for
// letter-avatars (used when a user hasn't uploaded a profile photo).
const AVATAR_COLORS = [
  '#0f172a', // navy (brand)
  '#be123c', // rose
  '#b45309', // amber
  '#15803d', // green
  '#0e7490', // cyan
  '#4338ca', // indigo
  '#a21caf', // fuchsia
  '#334155', // slate
  '#c2410c', // orange
  '#166534' // emerald
];

/** Simple deterministic string hash (djb2) so the same user always gets the same default color. */
function hashString(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 33) ^ str.charCodeAt(i);
  }
  return Math.abs(hash);
}

/** Returns the hex color to use for a user's letter-avatar: their chosen color if set, else a deterministic default. */
function avatarColorFor(user) {
  if (!user) return AVATAR_COLORS[0];
  if (user.avatarColor) return user.avatarColor;
  const seed = String(user._id || user.email || user.name || '');
  return AVATAR_COLORS[hashString(seed) % AVATAR_COLORS.length];
}

/** Returns the single uppercase initial to show on a letter-avatar. */
function avatarInitial(user) {
  if (!user) return '?';
  const source = (user.name || user.email || '?').trim();
  return source.charAt(0).toUpperCase();
}

module.exports = { AVATAR_COLORS, avatarColorFor, avatarInitial };
