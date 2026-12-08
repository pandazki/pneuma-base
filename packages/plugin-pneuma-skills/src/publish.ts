// What Pneuma Skills' own deploy sends to a host, built from a staged work: server/routes/export.ts
// (`/export/slides/player`, `/export/webcraft/download`) and server/routes/html-pages-export.ts
// (`collectDeployFiles`, `buildAggregationPage`). The generated pages follow Skills' templates as they are.
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { ITEM_FILES, type Fingerprint } from '@pneuma-base/kernel'
import { sha256 } from './native-files.js'
import { record, safeAssetPath, type WorkManifest } from './work-manifest.js'

/** A file of the published site, relative to its root. */
type PublishFile = { path: string; content: string }
type Work = Pick<WorkManifest, 'mode' | 'contentRoot' | 'contentSet' | 'slideWidth' | 'slideHeight'>
/** `dir` is what Skills' export reads (its content set); `root` is its workspace, which no read may leave. */
type Base = { root: string; dir: string }

const packagers: Record<string, (base: Base, work: Work) => Promise<PublishFile[] | null>> = { slide: slidePlayer, webcraft: webcraftSite, brand: artifact('brand-book.html') }

/** Whether Skills deploys works of this mode, so that one has `publish/` once its export succeeds. */
export const publishes = (mode: string) => Object.hasOwn(packagers, mode)

/**
 * Writes `publish/` into a staged work. A mode Skills does not deploy, or a work its export would refuse,
 * gets none.
 */
export async function stagePublish(source: string, work: Work): Promise<{ files: string[]; hashes: { path: string; fingerprint: Fingerprint }[] } | null> {
  const packager = Object.hasOwn(packagers, work.mode) ? packagers[work.mode] : undefined
  if (!packager) return null
  const root = await realpath(join(source, 'content'))
  // Skills answers any failure while building its export with an error, and its deploy then sends nothing.
  const site = await packager({ root, dir: join(root, work.contentRoot ?? '') }, work).catch(() => null)
  if (!site) return null
  const files = new Map(site.map(file => [file.path, file.content]))
  // Room is left for originals.tar, work.json and the thumbnail of a work this large.
  if (![...files.keys()].every(safeAssetPath) || files.size > ITEM_FILES - 3) return null
  const hashes: { path: string; fingerprint: Fingerprint }[] = []
  for (const [path, content] of files) {
    const target = join(source, 'publish', path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content, { flag: 'wx', mode: 0o600 })
    hashes.push({ path: 'publish/' + path, fingerprint: sha256(content) as Fingerprint })
  }
  return { files: [...files.keys()].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))), hashes }
}

const errorCode = (error: unknown) => error instanceof Error && 'code' in error ? error.code : undefined
const exists = (path: string) => stat(path).then(() => true, () => false)
const inside = (path: string, root: string) => path === root || path.startsWith(root + sep)

/** The path with its symbolic links resolved; a part that does not exist yet stays as written. */
async function canonicalPath(path: string): Promise<string | null> {
  for (let at = resolve(path), rest = ''; ; rest = join(basename(at), rest), at = dirname(at)) {
    try { return join(await realpath(at), rest) } catch (error) { if (errorCode(error) !== 'ENOENT') return null }
    if (dirname(at) === at) return null
  }
}

/** Whether `candidate` stays in `root` (canonical) once its links are resolved. */
async function contained(candidate: string, root: string) {
  if (!inside(resolve(candidate), root)) return false
  const path = await canonicalPath(candidate)
  return path !== null && inside(path, root)
}

async function escapes(base: Base, files: readonly unknown[]) {
  for (const file of files) if (typeof file === 'string' && !await contained(join(base.dir, file), base.root)) return true
  return false
}

async function manifestOf(base: Base): Promise<Record<string, unknown> | null> {
  if (await escapes(base, ['manifest.json'])) return null
  const data: unknown = JSON.parse(await readFile(join(base.dir, 'manifest.json'), 'utf8'))
  return record(data) ? data : null
}

async function replaceAsync(text: string, pattern: RegExp, replace: (match: RegExpExecArray) => Promise<string>) {
  let result = ''
  let last = 0
  for (const match of text.matchAll(pattern)) {
    result += text.slice(last, match.index) + await replace(match)
    last = match.index + match[0].length
  }
  return result + text.slice(last)
}

const ASSET_MIME = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif'], ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'], ['.woff', 'font/woff'], ['.woff2', 'font/woff2'], ['.ttf', 'font/ttf'], ['.otf', 'font/otf'],
])
const external = /^(https?:|data:|\/\/|#)/i

/** A reference as Skills resolves it: without its query or fragment, the `/content/` route prefix dropped; null for another absolute path. */
function localRef(ref: string): string | null {
  let cleaned = ref.split('?')[0]!.split('#')[0]!
  if (cleaned.startsWith('/content/')) cleaned = cleaned.slice(9)
  return cleaned.startsWith('/') ? null : cleaned
}

async function readAsDataUri(ref: string, resolveBase: string, root: string): Promise<string | null> {
  const cleaned = localRef(ref)
  if (cleaned === null) return null
  const absPath = join(resolveBase, cleaned)
  if (!await contained(absPath, root) || !await exists(absPath)) return null
  try {
    const mime = ASSET_MIME.get(extname(cleaned).toLowerCase()) ?? 'application/octet-stream'
    return `data:${mime};base64,${(await readFile(absPath)).toString('base64')}`
  } catch {
    return null
  }
}

/** Replace local asset references with inline data: URIs. */
async function inlineAssets(html: string, resolveBase: string, root: string): Promise<string> {
  // url(...) inside a stylesheet resolves against the stylesheet's own directory, as kami's ../_shared/ needs.
  html = await replaceAsync(html, /<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi, async ([match]) => {
    const ref = /href\s*=\s*["']([^"']+)["']/i.exec(match)?.[1]
    if (ref === undefined || external.test(ref)) return match
    const cleaned = localRef(ref)
    if (cleaned === null) return match
    const absPath = join(resolveBase, cleaned)
    if (!await contained(absPath, root) || !await exists(absPath)) return match
    try {
      const cssDir = dirname(absPath)
      const css = await replaceAsync(await readFile(absPath, 'utf8'), /url\(\s*["']?([^"')]+?)["']?\s*\)/gi, async ([m, r]) => {
        if (external.test(r!)) return m
        const dataUri = await readAsDataUri(r!, cssDir, root)
        return dataUri ? `url("${dataUri}")` : m
      })
      return `<style>/* inlined: ${cleaned} */\n${css}\n</style>`
    } catch {
      return match
    }
  })
  html = await replaceAsync(html, /(src\s*=\s*["'])([^"']+)(["'])/gi, async ([match, prefix, ref, suffix]) => {
    if (external.test(ref!)) return match
    const dataUri = await readAsDataUri(ref!, resolveBase, root)
    return dataUri ? `${prefix}${dataUri}${suffix}` : match
  })
  return replaceAsync(html, /url\(\s*["']?([^"')]+?)["']?\s*\)/gi, async ([match, ref]) => {
    if (external.test(ref!)) return match
    const dataUri = await readAsDataUri(ref!, resolveBase, root)
    return dataUri ? `url("${dataUri}")` : match
  })
}

/** Extract head/body content from a slide HTML file. */
async function extractSlideContent(filePath: string, file: string) {
  // Skills' export page names a missing slide by its manifest path, which, unlike the absolute path, stays the same in every staging.
  const html = await exists(filePath) ? await readFile(filePath, 'utf8') : `<p>Missing: ${file}</p>`
  let headContent = '', bodyContent = html, bodyStyle = '', bodyClass = ''
  if (html.includes('<!DOCTYPE') || html.includes('<html')) {
    const headMatch = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i)
    if (headMatch) headContent = headMatch[1]!
    const bodyTagMatch = html.match(/<body([^>]*)>/i)
    if (bodyTagMatch) {
      const attrs = bodyTagMatch[1]!
      const sm = attrs.match(/style\s*=\s*["']([^"']*)["']/i)
      if (sm) bodyStyle = sm[1]!
      const cm = attrs.match(/class\s*=\s*["']([^"']*)["']/i)
      if (cm) bodyClass = cm[1]!
    }
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)
    bodyContent = bodyMatch ? bodyMatch[1]!.trim() : html.replace(/<!DOCTYPE[^>]*>/gi, '').replace(/<\/?html[^>]*>/gi, '').replace(/<head[\s\S]*?<\/head>/gi, '').replace(/<\/?body[^>]*>/gi, '').trim()
  }
  return { headContent, bodyContent, bodyStyle, bodyClass }
}

/** Adapt CSS selectors for shadow DOM: :root/body/html → :host */
function adaptCssForShadow(html: string): string {
  return html.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_match, css: string) => {
    const adapted = css
      .replace(/(^|[},;\s]):root(?![-\w])/g, '$1:host')
      .replace(/(^|[},;\s])body(?![-\w])/g, '$1:host')
      .replace(/(^|[},;\s])html(?![-\w])/g, '$1:host')
    return `<style>${adapted}</style>`
  })
}

async function slidePlayer(base: Base, work: Work): Promise<PublishFile[] | null> {
  const baseDir = base.dir
  const manifest = await manifestOf(base)
  const slides = manifest?.slides
  if (!manifest || !Array.isArray(slides) || !slides.length) return null
  const files = slides.map(slide => record(slide) ? slide.file : undefined)
  if (await escapes(base, ['theme.css', ...files]) || !files.every(file => typeof file === 'string')) return null

  const W = work.slideWidth ?? 1280
  const H = work.slideHeight ?? 720
  const title = String(manifest.title || 'Slides')

  const themePath = join(baseDir, 'theme.css')
  let playerThemeCSS = await exists(themePath) ? await readFile(themePath, 'utf8') : ''
  playerThemeCSS = playerThemeCSS.replace(
    /(--font-sans\s*:\s*)([^;]*?)(,\s*)(sans-serif\s*;)/,
    `$1$2, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei"$3$4`,
  )
  const playerThemeShadow = playerThemeCSS ? adaptCssForShadow(`<style>${playerThemeCSS}</style>`) : ''
  const themeCSS = playerThemeCSS

  const playerHeadResources = new Set<string>()
  const playerSlideData: { shadowHtml: string; bodyClass: string }[] = []
  for (const file of files) {
    const sd = await extractSlideContent(join(baseDir, file), file)
    for (const m of sd.headContent.matchAll(/<link\b[^>]*fonts[^>]*(?:\/>|>)/gi)) playerHeadResources.add(m[0])
    const extraHostStyle = sd.bodyStyle ? `;${sd.bodyStyle}` : ''
    const hostStyle = `:host{display:block;width:100%;height:100%;overflow:hidden;position:relative;isolation:isolate;background-color:var(--color-bg,#fff)${extraHostStyle}}`
    const content = adaptCssForShadow(`${sd.headContent}${sd.bodyContent}`)
    // Inlined before JSON encoding: once stringified, the escaped quotes no longer match.
    const shadowHtml = await inlineAssets(`<style>${hostStyle}</style>${playerThemeShadow}${content}`, baseDir, base.root)
    playerSlideData.push({ shadowHtml, bodyClass: sd.bodyClass })
  }
  const headResources = Array.from(playerHeadResources).join('\n')
  const totalSlides = playerSlideData.length
  const thumbScale = 130 / W

  const bgMatch = themeCSS.match(/--color-bg\s*:\s*([^;]+)/)
  const primaryMatch = themeCSS.match(/--color-primary\s*:\s*([^;]+)/)
  const isLightBg = (() => {
    const v = (bgMatch?.[1] || '').trim().replace('#', '')
    if (v.length !== 6 && v.length !== 3) return false
    const hex = v.length === 3 ? v[0]! + v[0]! + v[1]! + v[1]! + v[2]! + v[2]! : v
    const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16)
    return (r * 299 + g * 587 + b * 114) / 1000 > 128
  })()
  const pBg = isLightBg ? '#f0f0f0' : '#09090b'
  const pSurface = isLightBg ? '#e5e5e5' : '#18181b'
  const pBorder = isLightBg ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.08)'
  const pFg = isLightBg ? '#1a1a1a' : '#fafafa'
  const pMuted = isLightBg ? '#737373' : '#a1a1aa'
  const pPrimary = (primaryMatch?.[1] || '#f97316').trim()
  const pBarBg = isLightBg ? 'rgba(255,255,255,0.88)' : 'rgba(24,24,27,0.85)'
  const pItemHover = isLightBg ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.03)'

  const playerHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${headResources}
<style>
${themeCSS}

/* Player chrome — colors derived from slide theme.
   IMPORTANT: .slide-page is a shadow DOM host — outer CSS must not set layout props on it.
   All layout (display, margin, padding, overflow, width, height) comes from :host inside shadow DOM. */
*:not(.slide-page):not(.mini-thumb) { box-sizing: border-box; }
*:focus { outline: none; }
html, body { height: 100%; overflow: hidden; background: ${pBg}; color: ${pFg}; font-family: 'Inter', system-ui, -apple-system, sans-serif; margin: 0; padding: 0; }
.outline::-webkit-scrollbar { display: none; }
.outline { scrollbar-width: none; }

.player-root { display: flex; height: 100%; }
.player-root.outline-hidden .outline { display: none; }

/* Outline */
.outline { width: 200px; flex-shrink: 0; background: ${pSurface}; border-right: 1px solid ${pBorder}; overflow-y: auto; overflow-x: hidden; }
.outline-list { display: flex; flex-direction: column; gap: 6px; padding: 12px; }
.outline-item { display: flex; align-items: center; gap: 8px; padding: 6px; border-radius: 8px; cursor: pointer; border: 2px solid transparent; transition: all 0.15s; flex-shrink: 0; }
.outline-item:hover { background: ${pItemHover}; }
.outline-item.active { border-color: ${pPrimary}; background: ${pItemHover}; }
.outline-num { font-size: 11px; font-weight: 600; color: ${pMuted}; min-width: 20px; text-align: center; flex-shrink: 0; }
.outline-item.active .outline-num { color: ${pPrimary}; }
.mini { width: 130px; aspect-ratio: ${W} / ${H}; overflow: hidden; border-radius: 4px; background: ${pSurface}; flex-shrink: 0; pointer-events: none; border: 1px solid ${pBorder}; }
.mini-thumb { width: ${W}px; height: ${H}px; transform: scale(${thumbScale}); transform-origin: top left; overflow: hidden; }

/* Stage */
.stage { flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative; min-width: 0; }
.slide-frame-wrap { overflow: hidden; border-radius: 8px; }
.slide-frame { position: relative; width: ${W}px; height: ${H}px; transform-origin: top left; }
/* Outer CSS on .slide-page: ONLY positioning + visibility. All layout props come from shadow DOM :host */
#frame .slide-page { position: absolute; inset: 0; visibility: hidden; z-index: 0; border-radius: 8px; box-shadow: 0 8px 32px rgba(0,0,0,${isLightBg ? "0.15" : "0.6"}); }
#frame .slide-page.active { visibility: visible; z-index: 1; }

/* Bottom bar — auto-hide */
.bottom-bar { position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 8px 16px; background: ${pBarBg}; backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid ${pBorder}; border-radius: 999px; z-index: 10; transition: opacity 0.3s, visibility 0.3s; }
.bottom-bar.hidden { opacity: 0; visibility: hidden; }
.bar-btn { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: none; border-radius: 999px; background: transparent; color: ${pMuted}; cursor: pointer; transition: all 0.15s; }
.bar-btn:hover { color: ${pFg}; background: ${pItemHover}; }
.bar-btn.active { color: ${pPrimary}; }
.bar-counter { font-size: 12px; color: ${pMuted}; min-width: 48px; text-align: center; font-variant-numeric: tabular-nums; }
.bar-divider { width: 1px; height: 16px; background: ${pBorder}; }
.zoom-label { font-size: 11px; color: ${pMuted}; min-width: 36px; text-align: center; cursor: pointer; }
.zoom-label:hover { color: ${pFg}; }
</style>
</head>
<body>
<div class="player-root outline-left" id="root">
  <div class="outline" id="outline">
    <div class="outline-list">
${playerSlideData.map((s, i) => {
      const cls = s.bodyClass ? ` ${s.bodyClass}` : "";
      return `      <div class="outline-item${i === 0 ? " active" : ""}" onclick="go(${i})">
        <span class="outline-num">${i + 1}</span>
        <div class="mini"><div class="mini-thumb${cls}" data-thumb="${i}"></div></div>
      </div>`;
    }).join("\n")}
    </div>
  </div>
  <div class="stage" id="stage">
    <div class="slide-frame-wrap" id="frame-wrap">
      <div class="slide-frame" id="frame">
${playerSlideData.map((s, i) => {
        const cls = s.bodyClass ? ` ${s.bodyClass}` : "";
        return `        <div class="slide-page${cls}${i === 0 ? " active" : ""}" data-slide="${i}"></div>`;
      }).join("\n")}
      </div>
    </div>
    <div class="bottom-bar" id="bar">
      <button class="bar-btn" onclick="go(cur-1)" title="Previous"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg></button>
      <span class="bar-counter" id="counter">1 / ${totalSlides}</span>
      <button class="bar-btn" onclick="go(cur+1)" title="Next"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg></button>
      <div class="bar-divider"></div>
      <button class="bar-btn" onclick="zoomOut()" title="Zoom out"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
      <span class="zoom-label" id="zoom-label" onclick="zoomFit()" title="Click to fit">Fit</span>
      <button class="bar-btn" onclick="zoomIn()" title="Zoom in"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
      <div class="bar-divider"></div>
      <button class="bar-btn" id="ol-left" onclick="setOL('left')" title="Outline"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg></button>
      <button class="bar-btn" id="ol-hidden" onclick="setOL('hidden')" title="Hide outline"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg></button>
    </div>
  </div>
</div>
<script>
var cur=0,total=${totalSlides},W=${W},H=${H};
var _slides=document.querySelectorAll("#frame .slide-page");
var thumbs=document.querySelectorAll(".outline-item");
var _zoomMode="fit"; // "fit" or number (percentage/100)
var _zoomScale=1;

function go(i){
  if(i<0||i>=total)return;
  _slides[cur].classList.remove("active");
  cur=i;
  _slides[cur].classList.add("active");
  document.getElementById("counter").textContent=(cur+1)+" / "+total;
  thumbs.forEach(function(t,j){t.classList.toggle("active",j===i)});
  thumbs[i].scrollIntoView({block:"nearest",inline:"nearest",behavior:"smooth"});
}

function calcFitScale(){
  var stage=document.getElementById("stage");
  var sw=stage.clientWidth-48,sh=stage.clientHeight-48;
  return Math.min(sw/W,sh/H);
}

function applyZoom(){
  var scale=_zoomMode==="fit"?calcFitScale():_zoomMode;
  _zoomScale=scale;
  var frame=document.getElementById("frame");
  var wrap=document.getElementById("frame-wrap");
  frame.style.transform="scale("+scale+")";
  wrap.style.width=Math.round(W*scale)+"px";
  wrap.style.height=Math.round(H*scale)+"px";
  document.getElementById("zoom-label").textContent=_zoomMode==="fit"?"Fit":Math.round(scale*100)+"%";
}

function zoomFit(){ _zoomMode="fit"; applyZoom(); }
function zoomIn(){
  var s=_zoomMode==="fit"?calcFitScale():_zoomMode;
  var steps=[0.5,0.75,1,1.25,1.5,2];
  for(var j=0;j<steps.length;j++){if(steps[j]>s+0.01){_zoomMode=steps[j];applyZoom();return;}}
}
function zoomOut(){
  var s=_zoomMode==="fit"?calcFitScale():_zoomMode;
  var steps=[0.5,0.75,1,1.25,1.5,2];
  for(var j=steps.length-1;j>=0;j--){if(steps[j]<s-0.01){_zoomMode=steps[j];applyZoom();return;}}
}

function setOL(pos){
  var root=document.getElementById("root");
  root.className="player-root outline-"+pos;
  localStorage.setItem("slide-ol",pos);
  ["left","hidden"].forEach(function(p){
    var b=document.getElementById("ol-"+p);
    if(b)b.classList.toggle("active",p===pos);
  });
  setTimeout(applyZoom,50);
}

// Bar auto-hide
var _barTimer=null;
function showBar(){
  var bar=document.getElementById("bar");
  bar.classList.remove("hidden");
  clearTimeout(_barTimer);
  _barTimer=setTimeout(function(){bar.classList.add("hidden")},2500);
}
document.addEventListener("mousemove",showBar);

// Init
var savedOL=localStorage.getItem("slide-ol")||"left";
setOL(savedOL);
applyZoom();
showBar();
window.addEventListener("resize",function(){if(_zoomMode==="fit")applyZoom()});

document.addEventListener("keydown",function(e){
  if(e.target.tagName==="INPUT"||e.target.tagName==="TEXTAREA")return;
  if(e.key==="ArrowRight"||e.key==="ArrowDown"){e.preventDefault();go(cur+1)}
  if(e.key==="ArrowLeft"||e.key==="ArrowUp"){e.preventDefault();go(cur-1)}
  if(e.key==="Home"){e.preventDefault();go(0)}
  if(e.key==="End"){e.preventDefault();go(total-1)}
});
</script>
<script type="application/json" id="__slide-data">${JSON.stringify(playerSlideData.map((s) => s.shadowHtml)).replace(/<\/script>/gi, "<\\/script>")}</script>
<script>
(function(){
  var data=JSON.parse(document.getElementById('__slide-data').textContent);
  // Main slides
  document.querySelectorAll('#frame .slide-page[data-slide]').forEach(function(el){
    var i=parseInt(el.dataset.slide);
    if(data[i]!=null){var sh=el.attachShadow({mode:'open'});sh.innerHTML=data[i]}
  });
  // Outline thumbnails
  document.querySelectorAll('.mini-thumb[data-thumb]').forEach(function(el){
    var i=parseInt(el.dataset.thumb);
    if(data[i]!=null){var sh=el.attachShadow({mode:'open'});sh.innerHTML=data[i]}
  });
})();
</script>
</body>
</html>`
  return [{ path: 'index.html', content: await inlineAssets(playerHtml, baseDir, base.root) }]
}

/**
 * A mode's own self-contained page (`artifactExport` in its manifest, server/routes/html-artifact-export.ts),
 * which its deploy sends as it is, as the site's one page.
 */
function artifact(file: string) {
  return async (base: Base): Promise<PublishFile[] | null> => (await escapes(base, [file]) ? null : [{ path: 'index.html', content: await readFile(join(base.dir, file), 'utf8') }])
}

async function webcraftSite(base: Base, work: Work): Promise<PublishFile[] | null> {
  const manifest = await manifestOf(base)
  const pages = manifest?.pages
  if (!manifest || !Array.isArray(pages) || !pages.length) return null
  const files = pages.map(page => record(page) ? page.file : undefined)
  if (await escapes(base, files) || !files.every(file => typeof file === 'string')) return null
  const title = manifest.title || 'WebCraft Project'
  if (typeof title !== 'string') return null
  const dir = work.contentSet || 'pages'
  const pageFileList: PublishFile[] = []
  for (const file of files) {
    pageFileList.push({ path: dir + '/' + file, content: await inlineAssets(await readFile(join(base.dir, file), 'utf8'), base.dir, base.root) })
  }
  if (pageFileList.length === 1) return [{ path: 'index.html', content: pageFileList[0]!.content }]
  return [{ path: 'index.html', content: buildAggregationPage(pageFileList, exportPageTitle(title)) }, ...pageFileList]
}

/** `document.title` of Skills' WebCraft export page, which its deploy names the index page after. */
const exportPageTitle = (title: string) => `${title} — Export`.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '')

function buildAggregationPage(pageFiles: PublishFile[], documentTitle: string) {
  const cards = pageFiles.map(f => {
    const name = f.path.split('/').pop()!.replace(/\.html$/i, '')
    const title = name.charAt(0).toUpperCase() + name.slice(1).replace(/-/g, ' ')
    return '<a href="' + f.path + '" class="agg-card"><div class="agg-card-title">' + title + '</div></a>'
  }).join('\n')

  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + documentTitle + '</title><style>'
    + 'body{margin:0;background:#09090b;color:#fff;font-family:system-ui,-apple-system,sans-serif;padding:40px;}'
    + '.agg-header{margin-bottom:32px;}'
    + '.agg-header h1{font-size:28px;font-weight:700;margin:0 0 8px;}'
    + '.agg-header p{color:#a1a1aa;font-size:14px;margin:0;}'
    + '.agg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;}'
    + '.agg-card{display:block;padding:24px;border-radius:12px;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.04);text-decoration:none;color:#fff;transition:all 0.15s;}'
    + '.agg-card:hover{background:rgba(255,255,255,0.08);border-color:rgba(249,115,22,0.3);}'
    + '.agg-card-title{font-size:15px;font-weight:500;}'
    + '</style></head><body>'
    + '<div class="agg-header"><h1>' + documentTitle + '</h1><p>' + pageFiles.length + ' page' + (pageFiles.length > 1 ? 's' : '') + '</p></div>'
    + '<div class="agg-grid">' + cards + '</div>'
    + '</body></html>'
}
