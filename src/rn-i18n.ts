// The shell's language, set before any screen reads a text.
import { getLocales } from 'expo-localization'
const i18n = require('./i18n')

i18n.setLocale(getLocales()[0]?.languageCode)

export const t: (text: string, vars?: Record<string, unknown>) => string = i18n.t
export const locale: () => string = i18n.locale
