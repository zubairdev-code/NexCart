const test = require('node:test');
const assert = require('node:assert/strict');

const { money, slugify, generateOrderNumber, generateSku, generateTrackingNumber } = require('../utils/helpers');
const { toCsv } = require('../utils/csv');
const { recordView, getRecentIds } = require('../utils/recentlyViewed');
const { normalisePhone } = require('../utils/notify');
const { avatarColorFor, avatarInitial, AVATAR_COLORS } = require('../utils/avatar');
const { t } = require('../utils/i18n');

test('money() formats to 2 decimal places, with thousand separators', () => {
  assert.equal(money(9), '9.00');
  assert.equal(money(19.5), '19.50');
  assert.equal(money(1999.999), '2,000.00');
});

test('slugify() produces URL-safe, lowercase slugs', () => {
  assert.equal(slugify('Wireless Mouse — Black'), 'wireless-mouse-black');
  assert.equal(slugify('  Extra   Spaces  '), 'extra-spaces');
});

test('generateOrderNumber() / generateSku() / generateTrackingNumber() produce unique, well-formed IDs', () => {
  const orderNumbers = new Set(Array.from({ length: 50 }, () => generateOrderNumber()));
  assert.equal(orderNumbers.size, 50, 'order numbers should not collide across 50 calls');

  const tracking = generateTrackingNumber();
  assert.match(tracking, /^VYT\d{9}$/);

  const sku = generateSku('TST');
  assert.match(sku, /^TST-[A-Z0-9]{6}$/);
});

test('toCsv() escapes commas, quotes, and newlines, and includes a UTF-8 BOM', () => {
  const csv = toCsv(
    [
      { label: 'Name', key: 'name' },
      { label: 'Price', key: 'price' }
    ],
    [{ name: 'Item, with comma', price: 10 }, { name: 'Quote "here"', price: 20 }]
  );
  assert.ok(csv.startsWith('\uFEFF'), 'should start with a BOM');
  assert.match(csv, /"Item, with comma"/);
  assert.match(csv, /"Quote ""here"""/);
});

test('recentlyViewed: dedupes, moves re-viewed items to front, and caps at 12', () => {
  const req = { session: {} };
  ['p1', 'p2', 'p3'].forEach((id) => recordView(req, id));
  assert.deepEqual(req.session.recentlyViewed, ['p3', 'p2', 'p1']);

  recordView(req, 'p1'); // re-view -> should jump back to the front, not duplicate
  assert.deepEqual(req.session.recentlyViewed, ['p1', 'p3', 'p2']);
  assert.deepEqual(getRecentIds(req, 'p1'), ['p3', 'p2']);

  for (let i = 0; i < 20; i++) recordView(req, 'x' + i);
  assert.equal(req.session.recentlyViewed.length, 12);
});

test('normalisePhone() converts local Pakistani formats to E.164', () => {
  assert.equal(normalisePhone('03001234567'), '+923001234567');
  assert.equal(normalisePhone('0300-123 4567'), '+923001234567');
  assert.equal(normalisePhone('(0300) 1234567'), '+923001234567');
  assert.equal(normalisePhone('00923001234567'), '+923001234567');
  assert.equal(normalisePhone('+923001234567'), '+923001234567');
  assert.equal(normalisePhone(''), null);
  assert.equal(normalisePhone('abc'), null);
});

test('avatarColorFor() is deterministic for the same user, and picks from the published palette', () => {
  const user = { _id: 'user-123', name: 'Zubair Zafar' };
  const first = avatarColorFor(user);
  const second = avatarColorFor(user);
  assert.equal(first, second, 'same user should always get the same color');
  assert.ok(AVATAR_COLORS.includes(first));

  const withExplicitColor = avatarColorFor({ ...user, avatarColor: '#ABCDEF' });
  assert.equal(withExplicitColor, '#ABCDEF', 'an explicitly chosen color should win');
});

test('avatarInitial() returns the first letter, uppercased, falling back to email', () => {
  assert.equal(avatarInitial({ name: 'zubair zafar' }), 'Z');
  assert.equal(avatarInitial({ email: 'ada@example.com' }), 'A');
  assert.equal(avatarInitial({}), '?');
});

test('i18n t() falls back to English, then to the raw key, and supports {placeholders}', () => {
  assert.equal(t('nav.shop', 'ur'), 'شاپ');
  assert.equal(t('nav.shop', 'en'), 'Shop');
  assert.equal(t('this.key.does.not.exist', 'en'), 'this.key.does.not.exist');
  const withVar = t('nav.free_shipping', 'en', { amount: '$75' });
  assert.match(withVar, /\$75/);
});
