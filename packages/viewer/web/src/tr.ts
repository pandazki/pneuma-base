// The page's own text, in the language of the server that serves it: the server writes it into
// <html lang> (zh-CN, ja or en). The Chinese in the code is the key; the translations are in locales/.
import { localeOf, sentencesIn, translator } from '@pneuma-base/sdk/i18n'
import { createElement, Fragment, type ReactNode } from 'react'
import en from './locales/en'
import ja from './locales/ja'

export const LOCALE = localeOf(document.documentElement.lang) ?? 'zh'
export const tr = translator(LOCALE, { en, ja })
export const sentences = (...parts: string[]): string => sentencesIn(LOCALE, parts)

/** The value given to tr where an element goes in the sentence. */
export const SLOT = '\uE000'

/** `text`, a sentence from tr with SLOT as one value, with `element` where the translation puts that value. */
export function placed(text: string, element: ReactNode): ReactNode {
  const [before, after] = text.split(SLOT)
  return createElement(Fragment, null, before, element, after)
}
