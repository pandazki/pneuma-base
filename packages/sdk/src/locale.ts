// The language this process speaks, decided once as it starts: every answer, page and description it
// writes is in it. ARCHITECTURE.md「语言」 (section 10).
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { localeOf, sentencesIn, type Locale } from './i18n.js'

/** The file on this machine that names its language, one word: zh, ja or en. The Mac app writes it. */
export const LANGUAGE_FILE = 'language'

function machineLanguage(env: NodeJS.ProcessEnv): string | null {
  try {
    return readFileSync(join(env.PNEUMA_BASE_HOME ?? join(homedir(), '.pneuma-base'), LANGUAGE_FILE), 'utf8').trim()
  } catch {
    return null
  }
}

/**
 * `PNEUMA_BASE_LANG`; else this machine's language file; else the locale of the environment
 * (`LC_ALL`, `LC_MESSAGES`, `LANG`); else English.
 */
export function processLocale(env: NodeJS.ProcessEnv): Locale {
  return localeOf(env.PNEUMA_BASE_LANG) ?? localeOf(machineLanguage(env)) ?? localeOf(env.LC_ALL || env.LC_MESSAGES || env.LANG) ?? 'en'
}

/** The language of this process. */
export const LOCALE: Locale = processLocale(process.env)

/** Sentences as one text in the language of the process. */
export const sentences = (...parts: string[]): string => sentencesIn(LOCALE, parts)

/**
 * A text file of a package in the language of the process: the `source` language's (Chinese unless
 * said) at `<dir><name>`, a translation at `<dir><locale>/<name>`. `dir` is a folder of the package,
 * from `import.meta.url`.
 */
export const localizedText = (dir: URL, name: string, source: Locale = 'zh'): string => readFileSync(new URL(LOCALE === source ? name : `${LOCALE}/${name}`, dir), 'utf8')
