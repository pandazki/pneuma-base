// An owner command's declared arguments, turned into what people read and fill in: the usage line
// and a form. The kernel checks a call by the same declaration, so the command line, help and the
// form in the UI cannot disagree.
import type { ActionInput, Call, CommandArgs, FlagParam, OwnerAnswer, OwnerCommand, OwnerParams, ParamOption, ParamValues, PluginContext, PositionalParam } from './types.js'
import { tr } from './tr.js'

/**
 * An owner command whose `run` gets the values typed by its `params`: each by name, a required one a
 * string, an optional one possibly null, a list or `many` a list, a boolean true or false; and, third,
 * what reads the value `params.secret` asks for (`CommandArgs.secret`).
 */
export function defineCommand<const P extends OwnerParams>(
  command: Omit<OwnerCommand, 'params' | 'run'> & {
    readonly params: P
    readonly run: (values: ParamValues<P>, ctx: PluginContext, secret: CommandArgs['secret']) => Promise<OwnerAnswer>
  },
): OwnerCommand {
  const { run, ...rest } = command
  // The kernel calls `run` only with values it checked against `params`.
  return { ...rest, run: (args, ctx) => run(args.values as ParamValues<P>, ctx, args.secret) }
}

/**
 * A hint as a placeholder in a usage line: `<grant name>`. A hint is also a form's label, so English
 * capitalizes it; in a line it starts lowercase, as hand-written text writes it (an acronym stays).
 */
export const placeholder = (hint: string): string => `<${/^[A-Z][a-z]/.test(hint) ? hint[0]!.toLowerCase() + hint.slice(1) : hint}>`

const slot = (a: PositionalParam) => {
  const one = `${placeholder(a.hint)}${a.many ? '…' : ''}`
  return a.required ? one : `[${one}]`
}

const flagSlot = (f: FlagParam) => {
  if (f.kind === 'boolean') return `[--${f.name}]`
  const value = f.options ? f.options.map((o) => o.value).join('|') : `${placeholder(f.hint)}${f.kind === 'list' ? '…' : ''}`
  return f.required ? `--${f.name} ${value}` : `[--${f.name} ${value}]`
}

/** How the arguments are written after the command's name, e.g. `<授权名称> --agent <授权对象> [--read-only]`. */
export function usageOf(params: OwnerParams): string {
  return [...(params.positional ?? []).map(slot), ...(params.flags ?? []).map(flagSlot)].join(' ')
}

/** A value fixed by the caller, so the form does not ask for it. */
export type FixedValue = string | readonly string[] | boolean

/**
 * The inputs and call of a form for an owner command. Each argument not in `fixed` is one input,
 * labelled with its hint, with its pattern and options; a list or `many` one takes a value per line,
 * a boolean is a choice of 否 or 是. `values` fills inputs before the person sees them; `choices`
 * makes an input a choice of the values that make sense on this page, such as the versions an item has.
 * The command's `secret` is a last, hidden input, sent as the call's standard input, unless `fixed`
 * gives its name `false`.
 */
export function formOf(
  command: { readonly name: string; readonly params: OwnerParams },
  opts: { fixed?: Readonly<Record<string, FixedValue>>; values?: Readonly<Record<string, string>>; choices?: Readonly<Record<string, readonly ParamOption[]>> } = {},
): { inputs: ActionInput[]; call: Extract<Call, { face: 'owner' }> } {
  const { params } = command
  const fixed = opts.fixed ?? {}
  const inputs: ActionInput[] = []
  const ask = (p: PositionalParam | FlagParam, many: boolean, options: ActionInput['options']): string => {
    const choices = opts.choices?.[p.name]
    inputs.push({
      name: p.name,
      label: p.hint,
      placeholder: null,
      value: opts.values?.[p.name] ?? null,
      options: choices === undefined ? options : choices.map((o) => ({ ...o })),
      ...(many ? { multiple: true } : {}),
      ...(p.pattern === undefined ? {} : { pattern: p.pattern }),
      ...(p.pick === undefined ? {} : { pick: p.pick }),
    })
    return `{${p.name}}`
  }
  const text = (v: FixedValue): string[] => (typeof v === 'boolean' ? [] : typeof v === 'string' ? [v] : [...v])
  const positional = (params.positional ?? []).flatMap((a) => {
    const v = fixed[a.name]
    return v === undefined ? [ask(a, a.many === true, null)] : text(v)
  })
  const flags: Record<string, string[] | true> = {}
  for (const f of params.flags ?? []) {
    const v = fixed[f.name]
    if (v === undefined) {
      const options = f.kind === 'boolean' ? [{ value: 'no', label: tr`否` }, { value: 'yes', label: tr`是` }] : f.options ? f.options.map((o) => ({ ...o })) : null
      flags[f.name] = [ask(f, f.kind === 'list', options)]
    } else if (v === true) flags[f.name] = true
    else if (v !== false) flags[f.name] = text(v)
  }
  const call: Extract<Call, { face: 'owner' }> = { face: 'owner', command: command.name, args: { positional, flags } }
  const secret = params.secret
  if (secret === undefined || fixed[secret.name] === false) return { inputs, call }
  inputs.push({ name: secret.name, label: secret.hint, placeholder: null, value: null, options: null, secret: true })
  return { inputs, call: { ...call, stdin: `{${secret.name}}` } }
}
