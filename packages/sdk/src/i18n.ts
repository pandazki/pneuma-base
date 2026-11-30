// The product's languages and how its text is translated. The text written in the code is the key: a
// tagged template, tr`已连接 ${n} 个 Agent`, looks up 「已连接 {0} 个 Agent」 in the catalog of the
// language and fills the placeholders. The product writes Chinese; a plugin may write another of the
// three. No Node here: the page uses it too.

/** The languages the product speaks. The language the code is written in has no catalog. */
export const LOCALES = ['zh', 'ja', 'en'] as const
export type Locale = (typeof LOCALES)[number]

/**
 * One language's translations: the key as the code writes it, with `{0}`, `{1}` … where the code interpolates, to
 * the translation. A translation can order the placeholders as its language needs, and choose a word
 * by a number: `{0|file|files}` is 「file」 when the value of `{0}` is 1, else 「files」.
 */
export type Catalog = Readonly<Record<string, string>>

/** Text in the translator's language, from a template whose text is the key. */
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
 * The translator for `locale`: the `source` language as written (Chinese unless said), any other from
 * its catalog. A key the catalog lacks is said as written; `node scripts/i18n.mjs check` (in `pnpm
 * lint`) keeps every key of the product translated, the conformance check's `languages` a plugin's.
 */
export function translator(locale: Locale, catalogs: Partial<Record<Locale, Catalog>>, source: Locale = 'zh'): Translate {
  const catalog = locale === source ? undefined : catalogs[locale]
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
