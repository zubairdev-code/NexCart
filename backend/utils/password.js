// Shared strong-password rule, used everywhere a password is typed by a person: registration,
// forgot/reset password, change password, and admin-created staff accounts. System-generated
// passwords (see generateStrongPassword) are built to always satisfy the same rule.

const MIN_LENGTH = 8;

const STRONG_PASSWORD_HINT =
  `At least ${MIN_LENGTH} characters, with a mix of letters, numbers, and a special character (e.g. ! @ # $ %).`;

/** True if the password has enough length and at least one letter, one number, and one special character. */
function isStrongPassword(pw) {
  if (typeof pw !== 'string' || pw.length < MIN_LENGTH) return false;
  const hasLetter = /[A-Za-z]/.test(pw);
  const hasNumber = /[0-9]/.test(pw);
  const hasSpecial = /[^A-Za-z0-9]/.test(pw); // anything that isn't a letter or digit counts as "special"
  return hasLetter && hasNumber && hasSpecial;
}

/** Random password that always satisfies isStrongPassword() — for admin-created / system-generated accounts. */
function generateStrongPassword(length = 12) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const numbers = '23456789';
  const special = '!@#$%&*?';
  const all = letters + numbers + special;

  const pick = (chars) => chars[Math.floor(Math.random() * chars.length)];
  let pw = pick(letters) + pick(numbers) + pick(special);
  while (pw.length < length) pw += pick(all);

  // Shuffle so the guaranteed letter/number/special aren't always in the first 3 positions.
  return pw
    .split('')
    .sort(() => Math.random() - 0.5)
    .join('');
}

module.exports = { MIN_LENGTH, STRONG_PASSWORD_HINT, isStrongPassword, generateStrongPassword };
