import { copyFile, mkdir } from 'node:fs/promises'
import { build } from 'esbuild'

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
})
await copyFile('src/cognition.md', 'dist/cognition.md')
for (const lang of ['en', 'ja']) {
  await mkdir(`dist/${lang}`, { recursive: true })
  await copyFile(`src/${lang}/cognition.md`, `dist/${lang}/cognition.md`)
}
