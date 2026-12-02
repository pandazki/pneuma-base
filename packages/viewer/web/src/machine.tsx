// This machine's settings, as rows after the library's own on the settings page. In a browser,
// how the page looks, kept in this browser. In the Mac app, how the app looks and the app's settings
// of this machine, which the app keeps and tells again whenever one changes, wherever it was changed.
// The app has no other settings window: its 设置… opens this page.
import { ClipboardPaste, FolderInput, Languages, MessageSquareReply, Palette, PanelsTopLeft, Power, SquareTerminal, Terminal, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { About, CopyButton } from './cells'
import { chooseScheme, useSchemeChoice, type SchemeChoice } from './scheme'
import { IN_SHELL, tellShell, type LanguageChoice } from './shell'
import { Select } from './controls'
import { tr } from './tr'
import { ClientMark, hintOf, useClients } from './session'
import { useEnv } from './env'

/** What the app tells of this machine's settings. */
type Machine = {
  appearance: SchemeChoice
  language: LanguageChoice
  ownerFiles: boolean
  desk: boolean
  deskSupported: boolean
  login: boolean
  loginNote: string | null
  pathLink: string | null
  pathFolder: string | null
  /** The folders on the owner's PATH they can write, null until looked up. */
  pathFolders: string[] | null
  pathNote: string | null
  /** The line to add to the shell profile when no folder can be written, and that profile's name. */
  profileLine: string
  profileFile: string
  launcherOnPath: boolean
  /** The command agents run, at its path on this machine. */
  launcher: string
  /** Whether the app may read what other apps copied, in a few words. */
  clipboard: { word: string; allowed: boolean }
}

const CHOICES: { value: SchemeChoice; label: string }[] = [
  { value: 'system', label: tr`跟随系统` },
  { value: 'light', label: tr`浅色` },
  { value: 'dark', label: tr`深色` },
]

/** Each language by its own name. */
const LANGUAGES: { value: LanguageChoice; label: string }[] = [
  { value: 'system', label: tr`跟随系统` },
  { value: 'zh', label: '简体中文' },
  { value: 'ja', label: '日本語' },
  { value: 'en', label: 'English' },
]

const isChoice = (v: unknown): v is SchemeChoice => v === 'system' || v === 'light' || v === 'dark'
const isLanguage = (v: unknown): v is LanguageChoice => LANGUAGES.some((l) => l.value === v)

function parse(v: unknown): Machine | null {
  if (typeof v !== 'object' || v === null) return null
  const m = v as Record<string, unknown>
  if (!isChoice(m.appearance)) return null
  const text = (x: unknown) => (typeof x === 'string' ? x : null)
  const clip = typeof m.clipboard === 'object' && m.clipboard !== null ? (m.clipboard as Record<string, unknown>) : {}
  return {
    appearance: m.appearance,
    language: isLanguage(m.language) ? m.language : 'system',
    ownerFiles: m.ownerFiles === true,
    desk: m.desk === true,
    deskSupported: m.deskSupported !== false,
    login: m.login === true,
    loginNote: text(m.loginNote),
    pathLink: text(m.pathLink),
    pathFolder: text(m.pathFolder),
    pathFolders: Array.isArray(m.pathFolders) ? m.pathFolders.filter((f): f is string => typeof f === 'string') : null,
    pathNote: text(m.pathNote),
    profileLine: text(m.profileLine) ?? '',
    profileFile: text(m.profileFile) ?? '',
    launcherOnPath: m.launcherOnPath === true,
    launcher: text(m.launcher) ?? '',
    clipboard: { word: text(clip.word) ?? '', allowed: clip.allowed === true },
  }
}

/** A path with the home folder written as ~. */
const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, '~')

/** The app's word on this machine's settings, asked once and kept up to date. */
function useMachine(): Machine | null {
  const [machine, setMachine] = useState<Machine | null>(null)
  useEffect(() => {
    const heard = (e: Event) => {
      const m = parse((e as CustomEvent<{ machine?: unknown }>).detail?.machine)
      if (m) setMachine(m)
    }
    window.addEventListener('pneuma-shell', heard)
    tellShell({ type: 'machine' })
    return () => window.removeEventListener('pneuma-shell', heard)
  }, [])
  return machine
}

function Row({ icon: Icon, name, note, about, children }: { icon: LucideIcon; name: string; note?: string | null; about?: string; children: ReactNode }) {
  return (
    <li data-acts="" data-lead="icon">
      <div className="min-w-0 flex-1">
        <div className="list-cell">
          <span className="cell">
            <Icon strokeWidth={1.75} aria-hidden />
            <span>{name}</span>
          </span>
          {about ? <About text={about} title={name} /> : null}
        </div>
        {note ? <p className="list-note">{note}</p> : null}
      </div>
      {children}
    </li>
  )
}

function Choice<T extends string>({ label, choices, value, onChange }: { label: string; choices: readonly { value: T; label: string }[]; value: T; onChange(choice: T): void }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {choices.map((c) => (
        <button key={c.value} type="button" role="radio" aria-checked={c.value === value} onClick={() => onChange(c.value)}>
          {c.label}
        </button>
      ))}
    </div>
  )
}

function Switch({ name, on, disabled = false, onChange }: { name: string; on: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return <button type="button" role="switch" className="switch" aria-checked={on} aria-label={name} disabled={disabled} onClick={() => onChange(!on)} />
}

function Section({ title, tools, children }: { title: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="section" aria-label={title}>
      <div className="section-head">
        <h3>{title}</h3>
        {tools}
      </div>
      <ul className="card list">{children}</ul>
    </section>
  )
}

function InBrowser() {
  const choice = useSchemeChoice()
  return (
    <Section title={tr`当前浏览器`}>
      <Row icon={Palette} name={tr`外观`}>
        <Choice label={tr`外观`} choices={CHOICES} value={choice} onChange={chooseScheme} />
      </Row>
    </Section>
  )
}

/**
 * 安装命令行工具: on, where the link is; already on PATH, that it is; else the folder to put it in,
 * from the writable ones on the owner's PATH, or with none the line to add to their shell profile.
 */
function PathRow({ machine }: { machine: Machine }) {
  const folders = machine.pathFolders ?? []
  const note = machine.pathNote ?? (machine.pathLink ? tr`已在 ${tilde(machine.pathLink)} 创建指向本机命令的链接。停用后移除该链接。` : machine.launcherOnPath ? tr`已在 PATH 中，可在终端中直接运行 pneuma-base。` : null)
  const unlinked = machine.pathLink === null && !machine.launcherOnPath
  return (
    <>
      <Row icon={SquareTerminal} name={tr`安装命令行工具`} note={note} about={tr`在 PATH 中的一个文件夹内创建名为 pneuma-base 的链接，指向本机命令。可选文件夹为 PATH 中可写入的文件夹。`}>
        <Switch name={tr`安装命令行工具`} on={machine.pathLink !== null} disabled={machine.launcherOnPath || (machine.pathLink === null && folders.length === 0)} onChange={(on) => tellShell({ type: 'machine-set', key: 'pathLink', value: on })} />
      </Row>
      {unlinked && folders.length > 0 ? (
        <Row icon={FolderInput} name={tr`安装位置`}>
          <Select label={tr`安装位置`} options={folders.map((f) => ({ value: f, label: tilde(f) }))} value={machine.pathFolder ?? folders[0] ?? ''} onChange={(value) => tellShell({ type: 'machine-set', key: 'pathFolder', value })} />
        </Row>
      ) : null}
      {unlinked && machine.pathFolders !== null && folders.length === 0 ? (
        <Row icon={FolderInput} name={tr`PATH 中没有可写入的文件夹`} note={tr`将以下一行添加到 ${machine.profileFile}，然后打开新的终端窗口：${machine.profileLine}`}>
          <CopyButton value={machine.profileLine} />
        </Row>
      ) : null}
    </>
  )
}

function InShell() {
  const machine = useMachine()
  if (machine === null) return null
  const set = (key: 'ownerFiles' | 'desk' | 'login', value: boolean) => tellShell({ type: 'machine-set', key, value })
  return (
    <Section title={tr`本机`}>
      <Row icon={Palette} name={tr`外观`}>
        <Choice label={tr`外观`} choices={CHOICES} value={machine.appearance} onChange={(value) => tellShell({ type: 'machine-set', key: 'appearance', value })} />
      </Row>
      <Row icon={Languages} name={tr`语言`}>
        <Choice label={tr`语言`} choices={LANGUAGES} value={machine.language} onChange={(value) => tellShell({ type: 'machine-set', key: 'language', value })} />
      </Row>
      <Row icon={FolderInput} name={tr`直接拷入的文件记为我导入`} about={tr`启用后，在访达中拷入资料库或直接修改的文件，记为我导入或我修改（检测到）。`}>
        <Switch name={tr`直接拷入的文件记为我导入`} on={machine.ownerFiles} onChange={(on) => set('ownerFiles', on)} />
      </Row>
      <Row
        icon={PanelsTopLeft}
        name={tr`在桌面上显示面板`}
        note={machine.deskSupported ? null : tr`需要 macOS 26 或更高版本。`}
        about={tr`桌面上显示最新条目和最近动态，位于所有窗口之下。拖到面板上的文件记为我导入；条目可拖出为副本。面板有大、中、小三种尺寸，在右键菜单中选择。`}
      >
        <Switch name={tr`在桌面上显示面板`} on={machine.desk} disabled={!machine.deskSupported} onChange={(on) => set('desk', on)} />
      </Row>
      {machine.desk && machine.deskSupported ? (
        <Row icon={ClipboardPaste} name={tr`读取剪贴板`} note={machine.clipboard.word} about={tr`允许后，其他应用复制的内容自动显示在桌面面板底部。`}>
          {machine.clipboard.allowed ? null : (
            <button type="button" className="btn" onClick={() => tellShell({ type: 'clipboard-guide' })}>
              {tr`允许…`}
            </button>
          )}
        </Row>
      ) : null}
      <PathRow machine={machine} />
      <Row icon={Power} name={tr`登录时启动`} note={machine.loginNote}>
        <Switch name={tr`登录时启动`} on={machine.login} onChange={(on) => set('login', on)} />
      </Row>
      <Row icon={Terminal} name={tr`命令路径`} note={tilde(machine.launcher)} about={tr`已连接的 Agent 通过此路径运行 pneuma-base。应用每次启动时将其指向内置的 Node 与命令行工具，移动或更新应用后重新打开一次即可。`}>
        <CopyButton value={machine.launcher} />
      </Row>
    </Section>
  )
}

export function MachineSettings() {
  return <>{IN_SHELL ? <InShell /> : <InBrowser />}<Section title={tr`会话`}><SessionRows /></Section></>
}

/** This machine's default client for sessions, chosen in place; 自动, the first one available. The clients to install are in 会话打开方式 above. */
function SessionRows() {
  const env = useEnv()
  const [clients, load] = useClients()
  useEffect(() => load(), [load])
  const choose = (value: string) =>
    env
      .onAction({ label: tr`设置默认客户端`, tone: 'default', confirm: null, inputs: [], call: { face: 'owner', command: 'session default', args: { positional: [], flags: value ? { target: [value] } : { reset: true } } } }, {}, true)
      .then(() => load(true))
  return (
    <Row icon={MessageSquareReply} name={tr`默认客户端`} note={tr`新建会话时使用。恢复会话时，每类来源使用上次选择的客户端。`}>
      <Select
        label={tr`默认客户端`}
        placeholder={tr`正在检查客户端…`}
        options={clients === null ? [] : [{ value: '', label: tr`自动` }, ...clients.options.map((o) => ({ value: o.id, label: o.label, icon: <ClientMark label={o.label} />, ...(hintOf(o) ? { hint: hintOf(o) } : {}), disabled: !o.available }))]}
        value={clients === null ? '\u0000' : (clients.saved ?? '')}
        onChange={(value) => void choose(value)}
      />
    </Row>
  )
}
