// The plugin's text in the language pneuma-base speaks: the code writes Chinese, src/locales/ holds
// Japanese and English, and `npm run i18n` keeps their keys in step with the code (PLUGINS.md「三种语言」).
import { LOCALE, translator } from '@pneuma-base/sdk'
import en from './locales/en.ts'
import ja from './locales/ja.ts'

export const tr = translator(LOCALE, { en, ja })
