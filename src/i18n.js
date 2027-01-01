// The English text is the key: t() returns it unchanged until a language with that
// entry is set. The WebView knows its language from the start; the shell, the worklet
// and the desktop main process call setLocale().
const dictionaries = {
  de: require('../i18n/de.json'),
  fr: require('../i18n/fr.json'),
  it: require('../i18n/it.json'),
}

let current = 'en'

function setLocale (tag) {
  const language = String(tag || '').slice(0, 2).toLowerCase()
  current = dictionaries[language] ? language : 'en'
}

const locale = () => current
const dictionary = () => dictionaries[current] || {}

function t (text, vars) {
  const found = dictionary()[text] || text
  if (!vars) return found
  return found.replace(/\{(\w+)\}/g, (all, name) => (name in vars ? String(vars[name]) : all))
}

if (typeof window !== 'undefined' && typeof navigator !== 'undefined') setLocale(navigator.language)

module.exports = { t, setLocale, locale, dictionary }
