// The language a command line speaks: PNEUMA_BASE_LANG, else this machine's language file (the Mac
// app writes it), else the environment's locale, else English. What it prints is in that language.
import { spawnSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { sandbox } from './helpers.js'

const BIN = fileURLToPath(new URL('../dist/bin.js', import.meta.url))
const HAN = /\p{Script=Han}/u
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const SPOKEN = { zh: (s: string) => HAN.test(s) && !KANA.test(s), ja: (s: string) => KANA.test(s), en: (s: string) => !HAN.test(s) && !KANA.test(s) }

describe('the language of the command line', () => {
  it('is PNEUMA_BASE_LANG, else the machine’s language file, else the locale, else English; the home page and the help are in it', () => {
    const s = sandbox()
    const lib = join(s.home, 'lib')
    expect(s.run(['init', lib]).code).toBe(0)
    const machineFile = join(s.home, '.pneuma-base', 'language')
    const said = (env: Record<string, string>, args: string[]) =>
      spawnSync(process.execPath, [BIN, ...args], { env: { PATH: process.env.PATH ?? '', HOME: s.home, PNEUMA_BASE_HOME: join(s.home, '.pneuma-base'), ...env }, encoding: 'utf8' }).stdout
    const table: [env: Record<string, string>, file: string | null, spoken: keyof typeof SPOKEN][] = [
      [{ PNEUMA_BASE_LANG: 'en' }, null, 'en'],
      [{ PNEUMA_BASE_LANG: 'ja' }, null, 'ja'],
      [{ PNEUMA_BASE_LANG: 'zh' }, null, 'zh'],
      [{}, 'ja', 'ja'],
      [{ PNEUMA_BASE_LANG: 'en' }, 'ja', 'en'],
      [{ LANG: 'zh_CN.UTF-8' }, 'en', 'en'],
      [{ LANG: 'ja_JP.UTF-8' }, null, 'ja'],
      [{ LANG: 'zh_CN.UTF-8' }, null, 'zh'],
      [{ LC_ALL: 'C', LANG: 'zh_CN.UTF-8' }, null, 'en'],
      [{}, null, 'en'],
    ]
    for (const [env, file, spoken] of table) {
      if (file === null) rmSync(machineFile, { force: true })
      else writeFileSync(machineFile, `${file}\n`)
      for (const args of [['show', 'home', '--library', lib], ['--help', '--library', lib]]) {
        const out = said(env, args)
        expect(out.length, `${JSON.stringify(env)} ${file} ${args[0]}`).toBeGreaterThan(0)
        expect(SPOKEN[spoken](out), `${JSON.stringify(env)} file ${file}: ${args.join(' ')} is not in ${spoken}:\n${out.slice(0, 300)}`).toBe(true)
      }
    }
  })
})
