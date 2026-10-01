const en = require('../i18n/en.json');
const ur = require('../i18n/ur.json');

const DICTS = { en, ur };
const SUPPORTED_LANGS = ['en', 'ur'];

/** Translates a key for the given language, falling back to English, then to the raw key itself.
 *  `vars`, if given, fills in {placeholder} tokens in the translated string, e.g.
 *  t('nav.free_shipping', 'ur', { amount: 'Rs 75' }) -> "Rs 75 سے زائد آرڈر پر مفت شپنگ"
 */
function t(key, lang, vars) {
  const dict = DICTS[lang] || DICTS.en;
  let str = dict[key] !== undefined ? dict[key] : (DICTS.en[key] !== undefined ? DICTS.en[key] : key);
  if (vars) {
    Object.keys(vars).forEach((k) => {
      str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), vars[k]);
    });
  }
  return str;
}

module.exports = { t, SUPPORTED_LANGS };
