import { LOCALE, translator } from '@pneuma-base/sdk'
import en from './locales/en.js'
import ja from './locales/ja.js'

export const tr = translator(LOCALE, { en, ja })
