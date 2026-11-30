import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const resolve = createRequire(import.meta.url).resolve

/**
 * The rules of theme.css that set the design tokens: light, dark under `data-scheme="dark"`, and the
 * system's faces under `data-shell`, as written there.
 */
function tokenRules(): string {
  const theme = readFileSync(here('./src/theme.css'), 'utf8')
  return [':root {', ":root:where([data-scheme='dark']) {", 'html[data-shell] {']
    .map((head) => {
      const start = theme.indexOf(`\n${head}\n`)
      const end = theme.indexOf('\n}\n', start)
      if (start === -1 || end === -1) throw new Error(`theme.css has no rule ${head}`)
      return theme.slice(start + 1, end + 2)
    })
    .join('\n')
}

/**
 * The frame kit, served at /plugin-kit/: frame.js as written, frame.css as its base followed by the
 * UI's own components, the two fonts the UI uses, and the desk panel's host page for a plugin's
 * component, preview.html, with the tokens written into it.
 */
function pluginKit(): Plugin {
  return {
    name: 'pneuma-plugin-kit',
    generateBundle() {
      const emit = (fileName: string, source: string | Uint8Array) => this.emitFile({ type: 'asset', fileName: `plugin-kit/${fileName}`, source })
      emit('frame.js', readFileSync(here('./kit/frame.js'), 'utf8'))
      emit('preview.html', readFileSync(here('./kit/preview.html'), 'utf8').replace('/* tokens */', tokenRules()))
      emit('frame.css', `${readFileSync(here('./kit/frame.css'), 'utf8')}\n${readFileSync(here('./src/components.css'), 'utf8')}`)
      emit('inter.woff2', readFileSync(resolve('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')))
      emit('mono.woff2', readFileSync(resolve('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2')))
    },
  }
}

// The page is built into ../dist/web, which the server serves next to its own code.
export default defineConfig({
  root: here('.'),
  base: './',
  plugins: [react(), tailwindcss(), pluginKit()],
  build: {
    outDir: here('../dist/web'),
    emptyOutDir: true,
  },
})
