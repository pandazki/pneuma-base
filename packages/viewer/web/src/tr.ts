// The page's own text, in the language of the server that serves it: the server writes it into
// <html lang> (zh-CN, ja or en). The Chinese in the code is the key; the translations are in locales/.
import { localeOf, translator } from '@pneuma-base/sdk/i18n'
import en from './locales/en'
import ja from './locales/ja'

export const LOCALE = localeOf(document.documentElement.lang) ?? 'zh'
export const tr = translator(LOCALE, { en, ja })
