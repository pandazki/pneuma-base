import { tr } from './tr.js'
// The command line, split in two steps: the flags every command takes, wherever they are written;
// then, once the words name a command, the rest by that command's own flags. How a flag takes
// values is the command's to say, so a boolean flag never takes the argument after it.

export type FlagKind = 'boolean' | 'value' | 'list'
/** `greedy`: a flag nobody declared takes what follows it up to the next flag. */
type Kind = FlagKind | 'greedy'

/** Flags every command takes, wherever they are written. */
const GLOBAL: Record<string, FlagKind> = { library: 'value', as: 'value', session: 'value', json: 'boolean' }
const GLOBAL_FLAGS = Object.keys(GLOBAL)

/**
 * How flags take values for `say`, whose arguments are the plugins', and for a flag written ahead of
 * the command's words. A flag this table does not know takes what follows it up to the next flag.
 */
const UNDECLARED_FLAGS: Readonly<Record<string, FlagKind>> = {
  to: 'value',
  imported: 'boolean',
  generated: 'boolean',
  source: 'value',
  by: 'value',
  from: 'list',
  'from-external': 'list',
  'include-archived': 'boolean',
  scene: 'value',
  origin: 'value',
  since: 'value',
  bare: 'boolean',
  agent: 'value',
  area: 'value',
  'read-only': 'boolean',
  force: 'boolean',
  dir: 'value',
  port: 'value',
  'no-open': 'boolean',
}

export type Flags = Map<string, string[] | true>

/** The command line with the global flags taken out: `rest` is everything else, in order. */
export type Line = { grant: string | null; global: Flags; rest: string[] }

export type Parsed = {
  grant: string | null // from a leading `@<name>`
  positional: string[]
  flags: Flags // the global ones and the command's own
}

export class UsageError extends Error {}

const isFlag = (token: string | undefined): token is string => token !== undefined && token.startsWith('--') && token.length > 2

/**
 * Reads the flag at `tokens[i]` into `flags` by its kind; answers the index of its last token.
 * `kindOf` answers undefined for a flag the caller leaves where it is: then nothing is read.
 */
function readFlag(tokens: readonly string[], i: number, kindOf: (name: string) => Kind | undefined, flags: Flags): number | null {
  const token = tokens[i] as string
  const eq = token.indexOf('=')
  const name = eq === -1 ? token.slice(2) : token.slice(2, eq)
  const kind = kindOf(name)
  if (kind === undefined) return null
  const values: string[] = eq === -1 ? [] : [token.slice(eq + 1)]
  if (kind === 'boolean' && values.length > 0) throw new UsageError(tr`--${name} 不接受值`)
  if (kind === 'value' && values.length === 0) {
    const next = tokens[i + 1]
    if (next === undefined || isFlag(next)) throw new UsageError(tr`--${name} 需要一个值`)
    values.push(next)
    i++
  } else if ((kind === 'list' || kind === 'greedy') && values.length === 0) {
    while (tokens[i + 1] !== undefined && !isFlag(tokens[i + 1])) values.push(tokens[++i] as string)
    if (kind === 'list' && values.length === 0) throw new UsageError(tr`--${name} 至少需要一个值`)
  }
  const before = flags.get(name)
  if (before !== undefined && kind !== 'list') throw new UsageError(tr`--${name} 只能出现一次`)
  flags.set(name, values.length === 0 ? true : [...(Array.isArray(before) ? before : []), ...values])
  return i
}

/** Takes the leading `@<grant>` and the global flags out of the command line, wherever they are. */
export function splitLine(argv: readonly string[]): Line {
  const line: Line = { grant: null, global: new Map(), rest: [] }
  let i = 0
  if (argv[0]?.startsWith('@')) {
    line.grant = argv[0].slice(1)
    i = 1
  }
  for (; i < argv.length; i++) {
    const read = isFlag(argv[i]) ? readFlag(argv, i, (name) => GLOBAL[name], line.global) : null
    if (read === null) line.rest.push(argv[i] as string)
    else i = read
  }
  line.rest = wordsFirst(line.rest)
  return line
}

/**
 * The tokens with the command's words in front. A command is named by the words before the first
 * flag, yet people and agents also write a verb's flag ahead of the verb. Leading flags whose size
 * the undeclared table knows (a switch, or one value) go behind the rest; any other stays put.
 */
function wordsFirst(rest: string[]): string[] {
  let end = 0
  while (isFlag(rest[end])) {
    const kind = rest[end]?.includes('=') ? 'boolean' : UNDECLARED_FLAGS[(rest[end] as string).slice(2)]
    if (kind === 'boolean') end += 1
    else if (kind === 'value' && rest[end + 1] !== undefined && !isFlag(rest[end + 1])) end += 2
    else break
  }
  return end === 0 || end === rest.length ? rest : [...rest.slice(end), ...rest.slice(0, end)]
}

/** The words that may name a command: the tokens before the first flag. */
export function leadingWords(line: Line): string[] {
  const end = line.rest.findIndex(isFlag)
  return end === -1 ? line.rest : line.rest.slice(0, end)
}

/**
 * The arguments after a command's `words`, read by the command's flags. `kinds` gives each flag the
 * command declares; a flag it does not declare is read as `undeclared` says: a switch the command
 * then refuses, a usage error, for `say` as the undeclared table says, or, for `show`, whose flags
 * are a page's parameters, as taking one value. Once `rawAfter` positionals are read, every token
 * after is one more as written, flags too: `ask`'s command line is another command's.
 */
export function parseCommand(line: Line, words: number, kinds: Readonly<Record<string, FlagKind>>, undeclared: 'switch' | 'error' | 'table' | 'value', command: string, rawAfter = Infinity): Parsed {
  const flags: Flags = new Map(line.global)
  const positional: string[] = []
  const tokens = line.rest.slice(words)
  const kindOf = (name: string): Kind => {
    const declared = Object.hasOwn(kinds, name) ? kinds[name] : undefined
    if (declared !== undefined) return declared
    if (undeclared === 'error') throw new UsageError(tr`${command} 不支持 --${name}`)
    if (undeclared === 'switch') return 'boolean'
    if (undeclared === 'value') return 'value'
    return UNDECLARED_FLAGS[name] ?? 'greedy'
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as string
    if (!isFlag(token) || positional.length >= rawAfter) positional.push(token)
    else i = readFlag(tokens, i, kindOf, flags) as number
  }
  return { grant: line.grant, positional, flags }
}

/** An owner command as the command line reads one: its name, and how each of its flags takes values. */
type Readable = { readonly name: string; readonly params: { readonly flags?: readonly { readonly name: string; readonly kind: FlagKind }[] } }

const nameWords = (name: string) => name.split(' ')

/** The owner command with the most words that start the typed words. */
export function matchCommand<C extends Readable>(commands: readonly C[], typed: readonly string[]): C | undefined {
  return commands.filter((c) => nameWords(c.name).every((w, i) => typed[i] === w)).sort((a, b) => nameWords(b.name).length - nameWords(a.name).length)[0]
}

/**
 * The arguments after the command's name, read by its `params`: a flag it does not declare is a
 * switch, which the owner face then refuses with the usage line.
 */
export function argsOf(command: Readable, line: Line): { positional: string[]; flags: Record<string, string[] | true> } {
  const kinds = Object.fromEntries((command.params.flags ?? []).map((f) => [f.name, f.kind]))
  const parsed = parseCommand(line, nameWords(command.name).length, kinds, 'switch', command.name)
  return { positional: parsed.positional, flags: Object.fromEntries(ownFlags(parsed)) }
}

export function flagValue(parsed: { flags: Flags }, name: string): string | null {
  const v = parsed.flags.get(name)
  return Array.isArray(v) ? (v[0] ?? null) : null
}

export function flagList(parsed: Parsed, name: string): string[] {
  const v = parsed.flags.get(name)
  return Array.isArray(v) ? v : []
}

export function hasFlag(parsed: { flags: Flags }, name: string): boolean {
  return parsed.flags.has(name)
}

/** The flags a command gave besides the global ones. */
export function ownFlags(parsed: Parsed): [string, string[] | true][] {
  return [...parsed.flags].filter(([name]) => !GLOBAL_FLAGS.includes(name))
}
