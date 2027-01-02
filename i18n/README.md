# Translations

German (`de.json`), French (`fr.json`) and Italian (`it.json`). Each file maps the
English text as the app shows it to its translation. `{name}`, `{app}`, `{n}` and the
like are placeholders. Where the text depends on a number, there is one entry for one
and one for many.

The code looks the texts up with `t()` (src/i18n.js, I18n.java); a text without an entry
stays English. The language follows the system.
Android system strings are in `android/app/src/main/res/values-*`.
