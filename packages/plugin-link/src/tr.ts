// This package's text in the language of the process. The Chinese in the code is the key; the
// translations are in locales/, which node scripts/i18n.mjs keeps in step with the code.
import { LOCALE, translator } from '@pneuma-base/kernel'
import en from './locales/en.js'
import ja from './locales/ja.js'

export const tr = translator(LOCALE, { en, ja })
