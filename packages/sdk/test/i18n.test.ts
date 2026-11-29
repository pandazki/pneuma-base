// A plugin's text in three languages: the Chinese it writes is the key, its catalogs say the rest.
import { describe, expect, it } from 'vitest'
import { localeOf, translator } from '../src/index.js'

describe('a translator', () => {
  const tr = (locale: 'zh' | 'ja' | 'en') =>
    translator(locale, {
      en: { '已连接 {0} 个 Agent': '{0} {0|agent|agents} connected', '{0} 移到 {1}': 'moved {1} from {0}', 只有中文: '' },
      ja: { '已连接 {0} 个 Agent': '{0} 個のエージェントを接続済み' },
    })

  it('says Chinese as written, any other language from its catalog with the values in their places, and Chinese where the catalog has no translation', () => {
    const n = 2
    const table: [locale: 'zh' | 'ja' | 'en', said: string, expected: string][] = [
      ['zh', tr('zh')`已连接 ${n} 个 Agent`, '已连接 2 个 Agent'],
      ['en', tr('en')`已连接 ${n} 个 Agent`, '2 agents connected'],
      ['en', tr('en')`已连接 ${1} 个 Agent`, '1 agent connected'],
      ['ja', tr('ja')`已连接 ${n} 个 Agent`, '2 個のエージェントを接続済み'],
      ['en', tr('en')`${'a'} 移到 ${'b'}`, 'moved b from a'],
      ['en', tr('en')`只有中文`, '只有中文'],
      ['ja', tr('ja')`${'a'} 移到 ${'b'}`, 'a 移到 b'],
    ]
    for (const [locale, said, expected] of table) expect(said, locale).toBe(expected)
  })

  it('reads the language a locale tag names, and none it does not speak', () => {
    const table: [tag: string | undefined, locale: string | null][] = [
      ['zh_CN.UTF-8', 'zh'],
      ['zh-Hans-CN', 'zh'],
      ['ja_JP.UTF-8', 'ja'],
      ['en_US', 'en'],
      ['en', 'en'],
      ['fr_FR.UTF-8', null],
      ['C', null],
      ['', null],
      [undefined, null],
    ]
    for (const [tag, locale] of table) expect(localeOf(tag), String(tag)).toBe(locale)
  })
})
