// The product's languages and how its text is translated. The Chinese written in the code is the key:
// a tagged template, tr`已连接 ${n} 个 Agent`, looks up 「已连接 {0} 个 Agent」 in the catalog of the
// language and fills the placeholders. No Node here: the page uses it too.

/** The languages the product speaks. Chinese is the source: it has no catalog. */
export const LOCALES = ['zh', 'ja', 'en'] as const
export type Locale = (typeof LOCALES)[number]

/**
 * One language's translations: the Chinese key, with `{0}`, `{1}` … where the code interpolates, to
 * the translation. A translation can order the placeholders as its language needs, and choose a word
 * by a number: `{0|file|files}` is 「file」 when the value of `{0}` is 1, else 「files」.
 */
export type Catalog = Readonly<Record<string, string>>

/** Text in the translator's language, from a template whose Chinese is the key. */
export type Translate = (text: TemplateStringsArray, ...values: unknown[]) => string

/** The catalog key of a template: its literal parts joined by the placeholders `{0}`, `{1}` …. */
export const keyOf = (parts: readonly string[]): string => parts.reduce((key, part, i) => (i === 0 ? part : `${key}{${i - 1}}${part}`), '')

const PLACEHOLDER = /\{(\d+)(?:\|([^|}]*)\|([^}]*))?\}/g

/** `text` with each placeholder replaced by its value, and each `{n|one|other}` by the word its value takes. */
export function fill(text: string, values: readonly unknown[]): string {
  return text.replace(PLACEHOLDER, (whole, index: string, one: string | undefined, other: string | undefined) => {
    const i = Number(index)
    if (i >= values.length) return whole
    if (one === undefined || other === undefined) return String(values[i])
    return Number(values[i]) === 1 ? one : other
  })
}

/**
 * The translator for `locale`: Chinese as written, any other language from its catalog. A key the
 * catalog lacks is said in Chinese; `node scripts/i18n.mjs check` (in `pnpm lint`) keeps every key translated.
 */
export function translator(locale: Locale, catalogs: Partial<Record<Exclude<Locale, 'zh'>, Catalog>>): Translate {
  const catalog = locale === 'zh' ? undefined : catalogs[locale]
  return (text, ...values) => {
    const key = keyOf(text)
    const said = catalog?.[key]
    return fill(said === undefined || said === '' ? key : said, values)
  }
}

/** Sentences as one text: Chinese and Japanese set them side by side, English with a space between. */
export const sentencesIn = (locale: Locale, parts: readonly string[]): string => parts.join(locale === 'en' ? ' ' : '')

/** The language a locale tag names, `zh_CN.UTF-8`, `ja-JP` or `en`; null for one the product does not speak. */
export function localeOf(tag: string | null | undefined): Locale | null {
  const language = tag?.toLowerCase().match(/^([a-z]{2,3})(?:[-_.@]|$)/)?.[1]
  return LOCALES.find((l) => l === language) ?? null
}
