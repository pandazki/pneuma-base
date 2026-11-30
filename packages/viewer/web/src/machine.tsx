// This machine's settings, as rows after the library's own on the settings page. In a browser,
// how the page looks, kept in this browser. In the Mac app, how the app looks and the app's settings
// of this machine, which the app keeps and tells again whenever one changes, wherever it was changed;
// the settings window, from the section's head, has the same and what needs more room.
import { FolderInput, Languages, Palette, PanelsTopLeft, Power, Settings2, SquareTerminal, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { About } from './cells'
import { chooseScheme, useSchemeChoice, type SchemeChoice } from './scheme'
import { IN_SHELL, tellShell, type LanguageChoice } from './shell'
import { tr } from './tr'
import { SessionSettings } from './session'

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
  launcherOnPath: boolean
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
  return { appearance: m.appearance, language: isLanguage(m.language) ? m.language : 'system', ownerFiles: m.ownerFiles === true, desk: m.desk === true, deskSupported: m.deskSupported !== false, login: m.login === true, loginNote: text(m.loginNote), pathLink: text(m.pathLink), pathFolder: text(m.pathFolder), launcherOnPath: m.launcherOnPath === true }
}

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

function InShell() {
  const machine = useMachine()
  if (machine === null) return null
  const set = (key: 'ownerFiles' | 'desk' | 'login' | 'pathLink', value: boolean) => tellShell({ type: 'machine-set', key, value })
  const path = machine.pathLink ?? (machine.launcherOnPath ? tr`已在 PATH 中` : null)
  return (
    <Section
      title={tr`本机`}
      tools={
        <button type="button" className="icon-btn" aria-label={tr`在设置窗口中打开`} data-tip={tr`在设置窗口中打开`} onClick={() => tellShell({ type: 'settings' })}>
          <Settings2 strokeWidth={1.75} aria-hidden />
        </button>
      }
    >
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
      <Row icon={SquareTerminal} name={tr`安装命令行工具`} note={path} about={tr`在 PATH 中的一个文件夹内创建名为 pneuma-base 的链接，指向本机命令。文件夹在设置窗口中选择。`}>
        <Switch name={tr`安装命令行工具`} on={machine.pathLink !== null} disabled={machine.launcherOnPath} onChange={(on) => set('pathLink', on)} />
      </Row>
      <Row icon={Power} name={tr`登录时启动`} note={machine.loginNote}>
        <Switch name={tr`登录时启动`} on={machine.login} onChange={(on) => set('login', on)} />
      </Row>
    </Section>
  )
}

export function MachineSettings() {
  return <>{IN_SHELL ? <InShell /> : <InBrowser />}<Section title="Sessions"><Row icon={SquareTerminal} name="Default client"><SessionSettings /></Row></Section></>
}
