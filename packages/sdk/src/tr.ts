// The sdk's own text (the deploy kit, paging) in the language of the process. The Chinese in the code
// is the key; the translations are in locales/, which node scripts/i18n.mjs keeps in step with the code.
import { translator } from './i18n.js'
import { LOCALE } from './locale.js'
import en from './locales/en.js'
import ja from './locales/ja.js'

export const tr = translator(LOCALE, { en, ja })
