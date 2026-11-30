// A `component` block: a plugin's own ES module drawn in the page itself, not in a frame. It draws into a
// shadow root of its own, so its styles and the page's keep to their sides; the page's tokens are
// inherited into it. The module is imported once per address, when a block first needs it, mounted with
// the block's data, updated when the view is fetched again or the scheme changes, and unmounted with the
// block; when it cannot be loaded or throws, the block's text stands in its place. ARCHITECTURE.md「插件自己的组件」;
// the module's side is typed in @pneuma-base/sdk/component.
import type { Block } from '@pneuma-base/kernel'
import type { ComponentHandle, ComponentHost, ComponentModule } from '@pneuma-base/sdk/component'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useEnv } from './env'
import { useScheme } from './scheme'
import { LOCALE } from './tr'

type Component = Extract<Block, { kind: 'component' }>

const modules = new Map<string, Promise<Partial<ComponentModule>>>()

/** The module at `url`, imported the first time a block asks for it. */
function load(url: string): Promise<Partial<ComponentModule>> {
  let module = modules.get(url)
  if (module === undefined) {
    module = import(/* @vite-ignore */ url) as Promise<Partial<ComponentModule>>
    modules.set(url, module)
  }
  return module
}

/** What the host's shadow root holds besides the component's own element. */
const BASE = ':host { display: block; min-width: 0; }'

export function ComponentView({ block }: { block: Component }) {
  const url = api.pluginUiUrl(block.plugin ?? '', block.module)
  // Another item is another mount: what the component keeps for one item (the page it shows) is not the next one's.
  return <Mounted key={`${url}\u0000${block.path ?? ''}`} block={block} url={url} />
}

type Live = { handle: ComponentHandle; block: Component; scheme: 'light' | 'dark' }

function Mounted({ block, url }: { block: Component; url: string }) {
  const { where } = useEnv()
  const scheme = useScheme()
  const host = useRef<HTMLDivElement>(null)
  const live = useRef<Live | null>(null)
  const [phase, setPhase] = useState<'loading' | 'shown' | 'failed'>('loading')
  const webRoot = useRef<Promise<string | null> | null>(null)
  const latest = useRef({ block, scheme })
  latest.current = { block, scheme }

  const hostOf = (b: Component, s: 'light' | 'dark'): ComponentHost => ({
    data: b.data,
    text: b.text,
    path: b.path ?? null,
    where,
    lang: LOCALE,
    scheme: s,
    // Asked for only when the component reads it.
    get webRoot() {
      webRoot.current ??= b.path === undefined ? Promise.resolve(null) : api.webRoot(b.path)
      return webRoot.current
    },
    fileUrl: api.fileUrl,
  })

  const fail = (error: unknown) => {
    console.warn(`component ${url}:`, error)
    setPhase('failed')
  }

  /** Mounts the module into a fresh element of the shadow root. */
  const mountWith = (module: Partial<ComponentModule>, shadow: ShadowRoot) => {
    if (typeof module.mount !== 'function') throw new Error('the module exports no mount')
    const style = document.createElement('style')
    style.textContent = BASE
    const root = document.createElement('div')
    shadow.replaceChildren(style, root)
    const { block, scheme } = latest.current
    const handle = module.mount(root, hostOf(block, scheme)) ?? {}
    live.current = { handle, block, scheme }
  }

  useEffect(() => {
    const el = host.current
    if (el === null) return
    let gone = false
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    load(url)
      .then((module) => {
        if (gone) return
        mountWith(module, shadow)
        setPhase('shown')
      })
      .catch((error: unknown) => {
        if (!gone) fail(error)
      })
    return () => {
      gone = true
      try {
        live.current?.handle.unmount?.()
      } catch (error) {
        console.warn(`component ${url}:`, error)
      }
      live.current = null
      shadow.replaceChildren()
    }
    // Mounted once per module and item; what changes after reaches it through update.
  }, [url])

  useEffect(() => {
    const now = live.current
    if (now === null || (now.block === block && now.scheme === scheme)) return
    try {
      if (now.handle.update) {
        now.handle.update(hostOf(block, scheme))
        live.current = { ...now, block, scheme }
        return
      }
      live.current = null
      now.handle.unmount?.()
      const shadow = host.current?.shadowRoot
      if (shadow) load(url).then((module) => mountWith(module, shadow)).catch(fail)
    } catch (error) {
      fail(error)
    }
  }, [block, scheme])

  return (
    <>
      <div
        ref={host}
        role="group"
        aria-label={block.text}
        hidden={phase === 'failed'}
        className={phase === 'loading' && block.height !== undefined ? 'loading skeleton' : undefined}
        style={phase === 'loading' && block.height !== undefined ? { minHeight: block.height } : undefined}
      />
      {phase === 'failed' ? <p className="component-fallback">{block.text}</p> : null}
    </>
  )
}
