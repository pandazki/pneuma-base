// The plugin contract's shapes, which a plugin and the kernel exchange. ARCHITECTURE.md「动词」 and 「插件机制」.
import type { WorkContext, WorkSubject } from './work-context.js'
import type { OriginRef, Provenance, ProvenanceVersion } from './provenance.js'
import type { IconName } from './icons.js'
import type { Description, PluginStorage, StorageFailure, Written } from './storage.js'

// Semantic primitives. Parsed once at the kernel's boundary.
export type LibraryPath = string & { readonly __brand: 'LibraryPath' } // library-relative, '/'-separated
export type Fingerprint = string & { readonly __brand: 'Fingerprint' } // sha256 of the content, hex
export type PluginName = string & { readonly __brand: 'PluginName' }
export type SyncObservation = { path: LibraryPath; token: string; fingerprint: Fingerprint }
export type Instant = string & { readonly __brand: 'Instant' } // ISO 8601
export type GrantId = string & { readonly __brand: 'GrantId' }

/**
 * Who someone is, one key for everything they do, so that a library can later be worked on by many
 * people and many agents. A library starts with one person, 我 (`ME`), its owner. An agent's key is its
 * grant's id, or, when it acts without a grant, its name (`agentId`); a plugin's is its name (`pluginId`).
 */
export type ActorId = string & { readonly __brand: 'ActorId' }
/** The person every library starts with: 我, its owner. */
export const ME = 'me' as ActorId
export const agentId = (name: string, grant: GrantId | null): ActorId => (grant ?? `agent:${name}`) as ActorId
export const pluginId = (name: string): ActorId => `plugin:${name}` as ActorId

export type Actor =
  | { kind: 'agent'; id: ActorId; name: string; grant: GrantId | null }
  | { kind: 'owner'; id: ActorId }
  | { kind: 'plugin'; id: ActorId; name: PluginName }

/** The actors, each with its key: the owner, 我; an agent by its name and the grant it acts with; a plugin acting on its own. */
export const OWNER_ACTOR: Actor = { kind: 'owner', id: ME }
export const agentActor = (name: string, grant: GrantId | null = null): Actor => ({ kind: 'agent', id: agentId(name, grant), name, grant })
export const pluginActor = (name: PluginName): Actor => ({ kind: 'plugin', id: pluginId(name), name })

export type Session = {
  id: string
  source: 'flag' | 'env' | 'minted'
  cwd: string
  machine: string
  /** Null unless the id came from an agent product whose layout the kernel knows and the file is there. */
  transcript: Transcript | null
  references?: OriginRef[]
}

/**
 * Where the session's conversation is on `Session.machine`: a pointer, never a copy. `path` writes the
 * home folder as `~`; `resume` is the command that continues the conversation there, null for a
 * product that has none.
 */
export type Transcript = { path: string; resume: string | null }

export type Grant = {
  id: GrantId
  name: string
  agent: string
  area: LibraryPath | null // a subfolder; null is the whole library
  readOnly: boolean
}

export type LibraryConfig = {
  format: 1
  id: string
  plugins: PluginName[]
  grants: Grant[]
  /** First-party defaults offered when this library last chose its plugins, including any it declined. */
  knownDefaultPlugins?: PluginName[]
}

export type Library = {
  readonly root: string // absolute real path
  readonly config: LibraryConfig
  readonly plugins: readonly Plugin[] // enabled in this library and present in the plugin table, in config order
  readonly unavailable: readonly PluginName[] // enabled in this library but absent from the plugin table
  /** The title of every plugin of the plugin table, enabled here or not, so a page names a plugin as a person would (同步, not sync). */
  readonly titles: ReadonlyMap<string, string>
  /** Names a later plugin claims that an earlier one holds, left out of the later one: a problem in every answer (K8). */
  readonly clashes: readonly PluginProblem[]
}

/**
 * `home` is this machine's `$PNEUMA_BASE_HOME`: local grant files, external plugins, plugin caches.
 * `pass`: where a named whole pass the operation runs reports how far it is and hears that it should
 * stop, given by the face that started it; absent, nobody watches and nothing stops it.
 */
export type Context = { library: Library; actor: Actor; session: Session; now: Instant; home: string; pass?: Pass }

/** How far a named whole pass is: `done` of `total` (at least `total` with `atLeast`; null while unknown), and one sentence that says so. */
export type PassProgress = { done: number; total: number | null; atLeast?: boolean; text: string }

/**
 * The channel of a named whole pass (deep check, registering everything in a directory): the command
 * line prints each report on standard error and stops on Ctrl-C; the page shows the reports with a way
 * to stop. The first report says how much the pass will do. `stopped` turns true once the person asks
 * it to stop; the pass then ends after the step under way, keeping what it did.
 */
export type Pass = { report(progress: PassProgress): void; stopped(): boolean }

/**
 * The context a plugin's hook receives: the operation's context, its cache directory outside the
 * library (`<home>/cache/<library id>/<plugin>/`, which the kernel does not create and whose deletion
 * must lose nothing), the kernel's helpers bound to the library (its record place is reached through
 * `tools.storage`), and its credentials on this machine.
 */
export type PluginContext = Context & { cacheDir: string; tools: PluginTools; secrets: PluginSecrets }

/**
 * The credentials the owner set for this plugin on this machine with `secret set`: kept under
 * `$PNEUMA_BASE_HOME`, outside every library, so never synced. A plugin reads only its own.
 */
export interface PluginSecrets {
  /** The value of the secret `name`, one the plugin declares; null when the owner has not set it here. */
  get(name: string): Promise<string | null>
  /**
   * Keeps `value` as the secret `name` on this machine, as `secret set` keeps it: for an owner command
   * that took a credential through `OwnerParams.secret`. Throws for a name the plugin does not declare,
   * an empty value or one longer than `secret set` takes, and in a hook or a view.
   */
  set(name: string, value: string): Promise<void>
}

/**
 * A credential a plugin reads, so the settings page can show whether it is set and offer to set
 * it. `title`: the name the page shows for it, such as 「API 密钥」; without one the page shows `name`,
 * which is what `secret set` takes. `optional`: the plugin works without it, such as a token only some
 * servers ask for; the page, `secret list` and a deploy target's `target set` then do not ask for it as missing.
 */
export type SecretDecl = { name: string; title?: string; description: string; optional?: boolean }

/** Where a library path lies: the content anyone may arrange, the archive, or the kernel's own files. */
export type Region = 'content' | 'archive' | 'kernel'
/** What an input names in the library: the path, where it lies, and the bundle it lies strictly inside, if any. */
export type Resolved = { path: LibraryPath; region: Region; bundle: LibraryPath | null }
/** A file a bundle counts, with the sha256 of its content. */
export type ManifestEntry = { path: string; fingerprint: Fingerprint; size: number }

/**
 * What a place holds as an item, from one glance: a file, a bundle (a directory with the marker), a
 * folder (a directory without it), something else (a link, a device), or nothing; with what storage
 * says the place is, null when nothing is there.
 */
export type ItemAt = { path: LibraryPath; kind: ItemKind | 'folder' | 'other' | 'none'; entry: Description | null }

/**
 * A registered item as the plugin that keeps the register has it: where it is (in the content or
 * the archive), a file or a directory item, the state token on record (null while unknown), and
 * whether its content's fingerprint is known.
 */
export type RegisteredItem = { place: LibraryPath; kind: ItemKind; token: string | null; fingerprinted: boolean }

/** A page of the register, by the bytes of the places, after the `after` asked; `total`: how many items are registered, when the keeper can say. */
export type RegisteredPage = { things: RegisteredItem[]; more: { after: string } | null; total: number | null }

/**
 * The kernel's helpers a plugin needs, bound to the operation's library so no call takes the root.
 * They are the running kernel's own code: what a bundle counts, how find splits and ranks never drift
 * from a plugin's copy. Paths are library paths unless named absolute. Storage is looked at only where
 * a plugin's records point: no tool walks the library.
 */
export interface PluginTools {
  /** What an agent wrote, relative to the library or absolute inside it; null when it names nothing in the library. */
  resolve(input: string): Promise<Resolved | null>
  regionOf(path: LibraryPath): Region
  /** Where a content path lies in the archive. */
  archivedPath(path: LibraryPath): LibraryPath
  /** The content path of an archived one; null for the archive itself. */
  originalPath(path: LibraryPath): LibraryPath | null
  /** What each path holds as an item, from one glance at the paths and their markers. */
  what(paths: readonly LibraryPath[]): Promise<ItemAt[]>
  /**
   * Writes the marker into the directory at `dir`, making it one item: the kernel's marker, so no plugin
   * keeps a copy of its text. A marker already there is written over; anything else there refuses. `hold`:
   * the hold the caller took on `dir`.
   */
  markBundle(dir: LibraryPath, opts?: { hold?: string }): Promise<Written | StorageFailure>
  /** The terms of a find's text, as the kernel splits them. */
  searchTerms(text: string | null, match: FindRequest['match']): string[]
  /** The hits to give from candidates, ranked as the kernel ranks its own. */
  rankHits<T>(candidates: readonly { hit: T; haystack: string }[], terms: readonly string[], match: FindRequest['match']): T[]
  /** How many hits each answerer gives at most when a find matches the words of a sentence. */
  readonly sentenceHits: number
  /** A put through the agent face, as the operation's actor and session, so every plugin hears it and it sends its event. */
  put(req: PutRequest): Promise<PutResult>
  /**
   * What is registered in the library, a page at a time by the bytes of the places (500 a page, at
   * most 1000), as the plugin that keeps the register answers: the first enabled one with
   * `registered`. With no such plugin the page is empty and `keeper` is null.
   */
  registered(opts?: { after?: string; limit?: number }): Promise<RegisteredPage & { keeper: PluginName | null }>
  /** Available to the sync carrier during a transfer. Binds verified content to metadata-only registrations. */
  recordSyncContent?(items: readonly SyncObservation[]): Promise<void>
  /** What its probes last found of the item at `path` on this machine, one per probe that has run; nothing runs for this. */
  probed(path: LibraryPath): Promise<Probed[]>
  /**
   * How the enabled plugin that presents the directory item at `path` shows it (`presents`): its kind's
   * icon, the view that opens it, and its card as that plugin gives it. Null when no plugin presents it.
   */
  presented(path: LibraryPath): Promise<{ icon: IconName; link: Link; card: ItemCard | null } | null>
  /**
   * The directory item at `path` as a site, as the enabled plugin that presents it gives it (`site`);
   * `none` when that plugin fails to. Null when no plugin gives one: the item's files as they are are its site.
   */
  site(path: LibraryPath): Promise<ItemSite | null>
  /** Storage, where the plugin's records point: looking at places, content when asked, writes with expectations, its own record place. */
  readonly storage: PluginStorage
}

export type Note = { plugin: PluginName; text: string; data?: unknown }
export type Section = { plugin: PluginName; title: string; body: string; data?: unknown }
export type PluginProblem = { plugin: PluginName; message: string }

/** Hooks answer without naming themselves; the kernel stamps the plugin's name. */
export type PluginNote = Omit<Note, 'plugin'>
export type PluginSection = Omit<Section, 'plugin'>
export type PluginHit = Omit<Hit, 'by'>
/** What `onFind` answers: its hits, or its hits and what it could not do, such as an embedding that did not answer (K8). */
export type PluginFindAnswer = PluginHit[] | { hits: PluginHit[]; problems: string[] }
/**
 * What `onPut` and `onArchive` answer: a note, or a note and what it could not do, such as an outside
 * step that failed after the verb itself succeeded. The kernel lists each problem as this plugin's (K8).
 */
export type PluginNoteAnswer = PluginNote | { note: PluginNote | null; problems: string[] }

// ---- put ----

/**
 * `P` is `string` in a request (as the caller wrote it) and `LibraryPath` once the kernel parsed it.
 * `imported`: taken in from outside the library (`put --imported`); `generated`: derived from other items (`put --generated`).
 * `via`: how the owner brought it (`put --by owner --via`), as the Mac app says it.
 */
export type Origin<P = LibraryPath> =
  | { kind: 'imported'; source: string | null; by: string | null; via?: OwnerVia }
  | { kind: 'generated'; from: P[]; outside: string[] }

/** How the owner brought an item: dropped or chosen (`upload`), a file pasted (`paste`), the clipboard's text or picture saved (`clipboard`). */
export const OWNER_VIAS = ['upload', 'paste', 'clipboard'] as const
export type OwnerVia = (typeof OWNER_VIAS)[number]

/** `directory`: a directory outside the library, placed as one item (a bundle). */
export type PlaceSource = { kind: 'file'; path: string } | { kind: 'directory'; path: string; expectedFingerprint?: string } | { kind: 'stdin'; content: Uint8Array }

/**
 * Paths are as the caller wrote them: library-relative or absolute. The kernel parses them.
 * `note`: one sentence on what this put changed. `observed`: the origin was seen, not said, as when
 * the app registers a file the owner copied in; only the owner may put so, and a later origin
 * somebody says replaces it. On placement, optional `expect` guards the observed destination
 * token (or 'empty'); a directory source's `expectedFingerprint` guards its staged bytes after storage exclusions.
 */
export type PutRequest =
  | { kind: 'register'; path: string; origin: Origin<string>; references?: OriginRef[]; note?: string | null; observed?: true }
  | { kind: 'place'; from: PlaceSource; to: string; expect?: string; origin: Origin<string>; references?: OriginRef[]; note?: string | null }
  | { kind: 'move'; from: string; to: string }

/**
 * `inside-bundle`: the path lies inside a bundle, which changes only as a whole; `subject` is the
 * bundle. A put refused because no plugin held the replaced content carries, as `notes`, why each
 * plugin with `revise` declined. `agent-session`: an agent put with `observed`, which is the owner's.
 * `ignored`: the library's ignore rules name the path. `busy`: another write holds the place, or it changed
 * while this one went; nothing changed. `too-many`: a directory with more files than one item takes
 * (5000); `subject` says how many at least. `content-mismatch`: the incoming bytes differ from
 * the supplied fingerprint and the item was not published. `machine-state`: the source is this machine's
 * `$PNEUMA_BASE_HOME` or lies in it, however it is spelled. `kept-out`: replacing a directory item would
 * take or count paths in it that are not its content (what its `.gitignore` excludes, ignored names);
 * `subject` names them.
 */
export type PutRefusal = 'content-mismatch' | 'outside-library' | 'outside-grant' | 'no-such-file' | 'would-overwrite' | 'inside-bundle' | 'agent-session' | 'ignored' | 'busy' | 'too-many' | 'machine-state' | 'kept-out'

export type PutResult =
  | { outcome: 'accepted'; path: LibraryPath; fingerprint: Fingerprint | null; copied: boolean; notes: Note[]; problems: PluginProblem[] }
  | { outcome: 'refused'; reason: PutRefusal; subject: string; notes: Note[]; problems: PluginProblem[] }

/**
 * What storage says an item is now: its state token, which is its identity until its content is read,
 * and its moment. `size` and `files` are a bundle's bytes and files when its content passed through
 * the kernel (copied in), else null; a file's `size` is its bytes and `files` 1.
 */
export type ThingNow = { token: string; kind: ItemKind; size: number | null; files: number | null; modifiedAt: Instant }

/**
 * What `onPut` receives after the kernel accepted a put. `note` is trimmed; blank or absent is null.
 * `fingerprint` is the content's when it passed through the kernel (a place copies it in and
 * fingerprints it in the same pass); a register or a move reads no content and gives null, and the
 * item is known by `now.token` until something asks for its content.
 */
export type AcceptedPut = { references?: OriginRef[] } & (
  | { kind: 'register'; path: LibraryPath; fingerprint: Fingerprint | null; now: ThingNow; origin: Origin; note: string | null; observed?: true }
  | {
      kind: 'place'
      path: LibraryPath
      fingerprint: Fingerprint
      now: ThingNow
      origin: Origin
      note: string | null
      source: { kind: 'file'; path: string } | { kind: 'directory'; path: string } | { kind: 'stdin' }
      copied: boolean
      /** The content it replaced through `revise`: its token, and its fingerprint when one was read. */
      previous: { token: string; fingerprint: Fingerprint | null } | null
    }
  | { kind: 'move'; from: LibraryPath; path: LibraryPath; fingerprint: Fingerprint | null; now: ThingNow }
  /**
   * A register of a directory that holds registered things (an open directory): the loose files of its
   * one level, a page of them at a time, each with what storage said of it; none of their content read.
   * A plugin registers the ones it does not know and leaves the ones it knows as they are.
   */
  | { kind: 'register-files'; path: LibraryPath; files: { path: LibraryPath; now: ThingNow }[]; origin: Origin; note: string | null; observed?: true }
)

/**
 * What `revise` receives: a place onto a path whose content is to be replaced. `token` is the state of
 * what is there now, which the kernel's write expects; `current` its fingerprint when one is known;
 * `incoming` the new content's, null for a directory not copied in yet.
 */
export type PlaceOverExisting = { path: LibraryPath; token: string; current: Fingerprint | null; incoming: Fingerprint | null }

/**
 * `held`: the plugin keeps the current content where the owner can get it back. The kernel then
 * writes the new content. `declined`: the kernel refuses the put and leaves the target as it is.
 */
export type ReviseOutcome = { outcome: 'held'; note: string | null } | { outcome: 'declined'; reason: string }

// ---- find, inspect, say, check ----

/**
 * `match`: `terms` matches any of the text's terms as written; `words` takes the words of a
 * sentence, ranks by how many distinct words matched, and each answerer gives its best few.
 * `filters` are words of a plugin's vocabulary; the kernel lists no file by name when any is given.
 * `skipOwnSession` leaves out what the caller's own session did, for start, which looks for what
 * the library already had; the kernel's listing by name cannot tell and ignores it.
 */
export type FindRequest = { text: string | null; match: 'terms' | 'words'; filters: Record<string, string>; includeArchived: boolean; skipOwnSession: boolean }
/**
 * `group` is a heading the answerer puts the hit under: hits with the same group are shown together
 * under it, at the place of the first. A grouped hit without a path describes the group itself.
 */
export type Hit = { path: LibraryPath | null; title: string; by: PluginName | 'kernel'; group: string | null; detail: string | null }
export type FindResult = { hits: Hit[]; problems: PluginProblem[] }

/**
 * `content`: give the item's content too, for a caller that cannot read files; `file` is one in a
 * bundle, relative to it; `fetch`: a file whose content is elsewhere (a placeholder) is fetched first.
 */
export type InspectRequest = { target: string; content?: { file: string | null; fetch?: boolean } }
/** One item of the library: a regular file, or a directory with the marker `.pneuma-item`. */
export type ItemKind = 'file' | 'bundle'
/**
 * An item as storage says it is now, read without its content: a file's size, a bundle's first level
 * (`entries`, at most 200, and at least how many more), the token. `fingerprint` only when the request
 * asked for content.
 */
export type FileFacts = {
  path: LibraryPath
  kind: ItemKind
  size: number | null
  modifiedAt: Instant
  token: string
  fingerprint: Fingerprint | null
  archived: boolean
  level?: Level
}
/** One level of a directory: its first entries by name, and at least how many follow. */
export type Level = { entries: { name: string; kind: 'file' | 'dir' | 'other'; size: number | null }[]; more: number }
/**
 * A directory that is no item, as inspect sees it: `open` when something registered lies in it (its
 * first level), `closed` otherwise (a probe within a budget: at least how many files, which project
 * markers at its top). `ignored`: a place the library's ignore rules name, and by which name or path.
 */
export type PlaceFacts =
  | { kind: 'open'; path: LibraryPath; level: Level }
  | { kind: 'closed'; path: LibraryPath; files: number; exceeded: boolean; markers: string[] }
  | { kind: 'ignored'; path: LibraryPath; by: { name: string } | { path: string } }
/**
 * An item's content, as inspect gives it when asked. `text`: a file of UTF-8 text within the kernel's
 * limit (256 KB). `other`: any other file, with its size and the media type its name says, null when
 * the name says none. `level`: one level of a bundle, or of a directory in it. `elsewhere`: only a
 * placeholder is on this machine; the content is with `provider` (the placeholder facet's, null when
 * not known), `size` bytes there, and is given when asked with `fetch`. `unavailable`: outside the
 * caller's grant, no such file in the bundle or nothing at the target, or a file asked of an item that
 * is no bundle.
 */
export type Content =
  | { kind: 'text'; path: LibraryPath; size: number; text: string }
  | { kind: 'other'; path: LibraryPath; size: number; type: string | null; why: 'not-utf8' | 'too-large' }
  | { kind: 'level'; path: LibraryPath; level: Level }
  | { kind: 'elsewhere'; path: LibraryPath; size: number | null; provider: string | null }
  | { kind: 'unavailable'; path: LibraryPath | null; reason: 'outside-grant' | 'no-such-file' | 'not-a-bundle' }
/**
 * `file`: the item the target names. `place`: a directory that is no item, or an ignored place, when that is
 * what the target names. `content` is there only when the request asked for it; `request`, when the
 * target is a request's id.
 */
export type InspectResult = { provenance?: Provenance; provenancePending?: true; version?: ProvenanceVersion; file: FileFacts | null; place?: PlaceFacts; sections: Section[]; problems: PluginProblem[]; content?: Content; request?: OwnerRequest }

export type SayRequest = { kind: string; about: string | null; text: string | null; args: Record<string, string[]> }
export type SayResult =
  | { outcome: 'heard'; by: PluginName; note: string; problems: PluginProblem[] }
  | { outcome: 'not-heard'; reason: 'no-plugin-for-kind' | 'refused' | 'plugin-failed'; note: string; problems: PluginProblem[] }

/** What a plugin's `onSay` answers. A heard answer may carry what it could not do; the kernel lists those as problems. */
export type SayAnswer =
  | { outcome: 'heard'; note: string; problems?: string[] }
  | { outcome: 'not-heard'; reason: 'refused'; note: string }

/**
 * `deep`: the named whole pass, which reads the content of every registered item (under `dir`, all of
 * them when null) and says how much first; without it check compares state tokens and reads no content.
 * The plugin that does the pass gives what it found as its first section.
 */
export type CheckRequest = { since: Instant | 'last' | null; includeArchived: boolean; deep?: { dir: LibraryPath | null } }
/**
 * `asks`: what only the owner can settle now, from every plugin's `onAsks`; an agent tells the owner.
 * `requests`: the caller's own requests (`ask`) the owner decided since it last saw them, the first
 * `TEXT_ROWS` of them, `more` decided ones the next check tells, and how many still wait.
 */
export type CheckResult = { sections: Section[]; asks: Ask[]; requests: { ended: OwnerRequest[]; pending: number; more?: number }; problems: PluginProblem[] }

// ---- ask ----

export type RequestId = string & { readonly __brand: 'RequestId' }

/**
 * `ask`: an agent asks the owner to run one of the owner's commands, saying why; `command` and `args`
 * are what the owner face's dispatch takes. `withdraw`: the agent that asked takes back one still pending.
 */
export type AskRequest = { kind: 'ask'; why: string; command: string; args: OwnerArgs } | { kind: 'withdraw'; id: string }

/** What the command answered when the owner approved: done, refused, or failed with a throw. */
export type RequestOutcome = { outcome: 'done'; text: string } | { outcome: 'refused'; reason: string; text: string } | Failure

export type RequestStatus =
  | { kind: 'pending' }
  | { kind: 'withdrawn'; at: Instant }
  | { kind: 'declined'; at: Instant; reason: string | null }
  | { kind: 'approved'; at: Instant; outcome: RequestOutcome }

/**
 * A request as the kernel reads it from its file: the agent that asked (its grant's id, null without
 * one), when and why, the command and its arguments, `line` the command as the owner would type it,
 * where it stands, and whether the asker has seen how it ended.
 */
export type OwnerRequest = {
  id: RequestId
  by: { name: string; grant: GrantId | null }
  at: Instant
  why: string
  command: string
  args: OwnerArgs
  line: string
  status: RequestStatus
  seen: boolean
}

/**
 * Why an ask is refused. `red-line`: a destructive command, which needs the owner in person.
 * `not-askable`: one that needs the owner's own input, or a request command. `run-it-yourself`: one
 * an agent may run. `too-many`: the agent already has the most requests pending.
 */
export type AskRefusal =
  | 'not-an-agent'
  | 'unknown-command'
  | 'usage'
  | 'red-line'
  | 'not-askable'
  | 'run-it-yourself'
  | 'too-many'
  | 'no-such-request'
  | 'not-yours'
  | 'not-pending'

/**
 * `again`: the same request from the same agent was already pending; it is the one answered. `act`:
 * what the asked command does, as it declares it (`OwnerAct`), when it declares it.
 */
export type AskResult =
  | { outcome: 'asked'; request: OwnerRequest; again: boolean; act?: OwnerActDone; problems: PluginProblem[] }
  | { outcome: 'withdrawn'; request: OwnerRequest; problems: PluginProblem[] }
  | { outcome: 'refused'; reason: AskRefusal; text: string; problems: PluginProblem[] }

// ---- archive ----

export type ArchiveRequest = { kind: 'archive' | 'unarchive'; path: string }
/** `ignored`: the library's ignore rules name the path. `busy`: another write holds it, or it changed while this one went; nothing moved. */
export type ArchiveRefusal = 'outside-library' | 'outside-grant' | 'no-such-file' | 'original-path-taken' | 'inside-bundle' | 'ignored' | 'busy'
export type ArchiveResult =
  | { outcome: 'accepted'; from: LibraryPath; to: LibraryPath; moved: boolean; notes: Note[]; problems: PluginProblem[] }
  | { outcome: 'refused'; reason: ArchiveRefusal; subject: string; problems: PluginProblem[] }

/** What `onArchive` receives. `moved` is false when the request was already satisfied. */
export type AcceptedArchive = { kind: 'archive' | 'unarchive'; from: LibraryPath; to: LibraryPath; moved: boolean }

// ---- the two faces ----

export interface AgentFace {
  put(req: PutRequest, ctx: Context): Promise<PutResult>
  find(req: FindRequest, ctx: Context): Promise<FindResult>
  inspect(req: InspectRequest, ctx: Context): Promise<InspectResult>
  say(req: SayRequest, ctx: Context): Promise<SayResult>
  check(req: CheckRequest, ctx: Context): Promise<CheckResult>
  archive(req: ArchiveRequest, ctx: Context): Promise<ArchiveResult>
  /** The kernel's own: no plugin hook stands behind it, so it answers the same in a library with no plugin. */
  ask(req: AskRequest, ctx: Context): Promise<AskResult>
}

export type Verb = keyof AgentFace

export type OwnerArgs = { positional: string[]; flags: Record<string, string[] | true> }

export type OwnerResult =
  | { outcome: 'done'; text: string; data?: unknown; problems: PluginProblem[] }
  | { outcome: 'refused'; reason: string; text: string; offer?: Action; problems: PluginProblem[] }

/**
 * What an owner command's `run` answers. The kernel adds `problems`. A refusal may `offer` one
 * action the person can take instead, such as disabling a plugin that refused anyway: the page shows
 * it beside the refusal, and it runs as any button does, asking its `confirm` first.
 */
export type OwnerAnswer = { outcome: 'done'; text: string; data?: unknown } | { outcome: 'refused'; reason: string; text: string; offer?: Action }

/** A value a `value` flag takes, and what it means, for people. */
export type ParamOption = { value: string; label: string }

/**
 * One argument by position. `hint`: a few Chinese words for what to write, shown as `<hint>` in the
 * usage line and as the form's label. `many`: it takes the rest, one or more when `required`, else
 * none or more; only the last may. `pattern`: a regular expression each value matches whole (`u` flag).
 * `pick`: what the value names, so the form offers a way to pick it (`ActionInput.pick`).
 */
export type PositionalParam = { readonly name: string; readonly hint: string; readonly required?: boolean; readonly many?: boolean; readonly pattern?: string; readonly pick?: InputPick }

/**
 * One flag, `--<name>`. `value` takes exactly one value, `list` one or more up to the next flag,
 * `boolean` none, and is never required. A `value` flag with `options` takes only those values.
 */
export type FlagParam = {
  readonly name: string
  readonly hint: string
  readonly kind: 'value' | 'list' | 'boolean'
  readonly required?: boolean
  readonly pattern?: string
  readonly options?: readonly ParamOption[]
  readonly pick?: InputPick
}

/**
 * A value the command reads besides its arguments, such as a credential: typed hidden in a terminal,
 * standard input elsewhere, a hidden field on the page. `name` names the form's input; `hint` is the
 * question and the input's label.
 */
export type SecretParam = { readonly name: string; readonly hint: string }

/**
 * How a command's arguments are written. The command line parses by it, the kernel checks by it, and
 * help and forms are made from it. `secret`: the one value it reads with `CommandArgs.secret`.
 */
export type OwnerParams = { readonly positional?: readonly PositionalParam[]; readonly flags?: readonly FlagParam[]; readonly secret?: SecretParam }

/** The checked values of a call, by argument name. */
export type OwnerValues = { readonly [name: string]: string | readonly string[] | boolean | null }

type Each<L> = L extends readonly (infer E)[] ? E : never
type NameOf<T> = T extends { name: infer N extends string } ? N : never
type PositionalValue<A> = A extends { many: true } ? readonly string[] : A extends { required: true } ? string : string | null
type FlagValue<F> = F extends { kind: 'boolean' } ? boolean : F extends { kind: 'list' } ? readonly string[] : F extends { required: true } ? string : string | null
/** The values of `P` by name: a required value is a string, an optional one may be null, a list or `many` is a list, a boolean is true or false. */
export type ParamValues<P extends OwnerParams> = { readonly [A in Each<P['positional']> as NameOf<A>]: PositionalValue<A> } & {
  readonly [F in Each<P['flags']> as NameOf<F>]: FlagValue<F>
}

/**
 * What an owner command's `run` gets: the arguments as written, and their values by name as checked
 * against `params`. `secret`: the value `params.secret` asks for, read when first called and the same
 * after; less one final newline, and null when empty, when none was given (always from MCP) or when
 * the command declares none. It is in no argument, event or activity row.
 */
export type CommandArgs = OwnerArgs & { readonly values: OwnerValues; readonly secret: () => Promise<string | null> }

/**
 * A command a plugin adds to the owner face. The kernel refuses a destructive one in an agent session
 * or without confirmation, and an `ownerOnly` one in an agent session, without asking: it changes no
 * data but decides for the owner, such as what is published or where the library syncs.
 *
 * `params` declares its arguments; a command that takes none declares `{}`. The command line reads a
 * call by them, the kernel refuses one that does not fit them before `run`, help shows the usage made
 * from them, and a page's form is made from them with `formOf`. Write the command with
 * `defineCommand` to get the values typed.
 */
export interface OwnerCommand {
  readonly name: string // `<plugin> ` and one or more words, e.g. 'ledger copies restore'
  readonly summary: string
  readonly params: OwnerParams
  readonly destructive: boolean
  readonly ownerOnly: boolean
  /** It changes nothing, in the library or outside it, and takes nothing out, such as a listing: looking is no act, and the audit keeps no fact of it. */
  readonly readOnly?: boolean
  /** What it does, for its row in the audit; without it the row is the command itself. */
  readonly act?: OwnerAct
  /** It configures plugins, targets or embeddings without changing items; its event is news only after an agent's first visit. */
  readonly setup?: boolean
  /**
   * An owner-only command that loses no data can be asked for: an agent asks with `ask`, and the
   * owner approves with one act. `false`: it cannot, as one the owner has to do in person.
   */
  readonly askable?: false
  readonly run: (args: CommandArgs, ctx: PluginContext) => Promise<OwnerAnswer>
}

/**
 * What an owner command does, as its row in the audit says it: the kind of act, drawn as an icon, and
 * what it was done to: the argument named `object` (a positional or a flag of its `params`), or the
 * first given of several named, else `name`, a fixed name such as 归档.
 */
export type OwnerAct = { readonly kind: FeedAct; readonly object?: string | readonly string[]; readonly name?: string }

// ---- events ----

export type Failure = { outcome: 'failed'; message: string }

/** An owner command run because the owner approved an agent's request: which request, and who asked. */
export type Requested = { id: RequestId; by: OwnerRequest['by'] }

/**
 * One per operation of either face, sent to every plugin's `observe` after the operation. An owner
 * operation that runs an approved request carries `request`.
 */
export type Event =
  | { [V in Verb]: { face: 'agent'; verb: V; request: Parameters<AgentFace[V]>[0]; result: Awaited<ReturnType<AgentFace[V]>> | Failure } }[Verb]
  | { face: 'owner'; command: string; args: OwnerArgs; destructive: boolean; readOnly: boolean; setup: boolean; act?: OwnerActDone; request?: Requested; result: OwnerResult | Failure }

/** An owner command's `act` as it ran: the kind, and what it was done to as the call gave it, or null. */
export type OwnerActDone = { kind: FeedAct; object: string | null }

// ---- the extension point ----

export type CognitionSection = { title: string; text: string }
export type StorageDecl = { dir: string; kind: 'body' | 'cache' } // relative to the plugin's own directory

export type ProvenanceArg = string | { readonly slot: 'native-id' | 'prompt'; readonly prefix?: string }

export type ProvenanceOpenRule = {
  readonly schema: 1
  readonly namespace: string
  readonly target: string
  readonly label: string
  readonly operation: 'open' | 'resume-exact'
  readonly idFormat: 'uuid' | 'token'
  readonly launch:
    | { readonly kind: 'desktop'; readonly client: 'codex' | 'claude-code' }
    | { readonly kind: 'orca'; readonly agent: 'codex' | 'claude' }
    | { readonly kind: 'cli'; readonly program: string; readonly args: readonly ProvenanceArg[]; readonly start?: readonly ProvenanceArg[] }
    | { readonly kind: 'url'; readonly bundle: string; readonly prefix: string; readonly scopeQuery?: string }
}

/** An object with only a contract, a name and empty lists is a valid plugin. */
export interface Plugin {
  /** The plugin contract it is written against: the sdk's `CONTRACT` (2), the only one the kernel runs. */
  readonly contract: number
  readonly name: PluginName
  /** Its own version, for people. */
  readonly version?: string
  /** The name a person would say, such as 溯源 for `ledger`; its `name` stays the identifier. */
  readonly title?: string
  /** What it does, in a short Chinese line for people: about twenty characters at most. */
  readonly summary?: string
  /** What it brings, said whole, shown on demand beside its title. */
  readonly about?: string
  readonly cognition: CognitionSection | null
  readonly provenance?: readonly ProvenanceOpenRule[]
  /**
   * With `revise`: whether it holds every replaced content (`every`) or only some (`some`, the
   * default), such as only what an agent declared. The description's same-name rule follows (K6).
   */
  readonly keeps?: 'every' | 'some'
  readonly storage: readonly StorageDecl[]
  readonly statements: readonly string[]
  readonly ownerCommands: readonly OwnerCommand[]
  /** The credentials it reads with `ctx.secrets.get`, each with one Chinese line on what it is for. */
  readonly secrets?: readonly SecretDecl[]

  // Hooks are function-typed properties, not methods, so a hook is checked strictly against what the kernel gives it.
  readonly onPut?: (req: AcceptedPut, ctx: PluginContext) => Promise<PluginNoteAnswer | null>
  readonly revise?: (req: PlaceOverExisting, ctx: PluginContext) => Promise<ReviseOutcome>
  readonly onFind?: (req: FindRequest, ctx: PluginContext) => Promise<PluginFindAnswer>
  /** What it knows about paths that others found and it did not: each hit is about one of `paths`. */
  readonly onFound?: (paths: readonly LibraryPath[], req: FindRequest, ctx: PluginContext) => Promise<PluginHit[]>
  /** Selected item or scene evidence held by this library plugin. */
  readonly onWorkContext?: (subject: WorkSubject, ctx: PluginContext) => Promise<WorkContext | null>
  readonly onInspect?: (req: InspectRequest, ctx: PluginContext) => Promise<PluginSection[]>
  readonly onSay?: (req: SayRequest, ctx: PluginContext) => Promise<SayAnswer>
  readonly onCheck?: (req: CheckRequest, ctx: PluginContext) => Promise<PluginSection[]>
  /**
   * What only the owner can settle now, such as an item declared deployable that is not published yet.
   * Read-only: the home page asks on every look, and `check` gives the same to agents.
   */
  readonly onAsks?: (ctx: PluginContext) => Promise<PluginAsk[]>
  /**
   * A paragraph appended to its cognition section, from its own records, such as what the target it is
   * set to asks of what is published; null adds nothing. Asked whenever the kernel writes the
   * description: on a configuration change, and after any of its `setup` commands answered done.
   */
  readonly onDescribe?: (ctx: PluginContext) => Promise<string | null>
  readonly onArchive?:(req: AcceptedArchive, ctx: PluginContext) => Promise<PluginNoteAnswer | null>
  readonly observe?: (event: Event, ctx: PluginContext) => Promise<void>
  /** After the owner deleted items (`archive purge`, `delete`), with their library paths as they were, in the archive or not. */
  readonly onPurged?: (paths: readonly LibraryPath[], ctx: PluginContext) => Promise<void>
  /** Once, after `plugin enable` enabled it in a library. A problem it answers, or a throw, is shown in the answer of `plugin enable`, which still succeeds. */
  readonly onAdd?: (ctx: PluginContext) => Promise<void | { problems: string[] }>
  /**
   * Before `plugin disable` takes it out. It may refuse with a Chinese sentence saying why and what to
   * do first. `plugin disable <name> --force` removes it all the same, and the answer repeats the sentence.
   */
  readonly onRemove?: (ctx: PluginContext) => Promise<void | { refuse: string }>
  /**
   * One page of what was registered before it was enabled, as `tools.registered` gives it: what it would
   * have learned from the puts it did not hear. The kernel's backfill calls it page after page, on
   * `plugin enable` of a library that has registered items and on `plugin backfill`; a page may come
   * again after an interruption, so learning one twice must change nothing.
   */
  readonly catchUp?: (items: readonly RegisteredItem[], ctx: PluginContext) => Promise<void>

  /**
   * The directories its records make open: each holds, at some depth, something registered. The kernel
   * adds the root; the management UI's change poll looks at these and at no other directory.
   */
  readonly openDirs?: (ctx: PluginContext) => Promise<LibraryPath[]>
  /**
   * It keeps the register: a page of what is registered, by the bytes of the places after `after`, at
   * most `limit` items. The kernel asks the first enabled plugin that has it whenever a plugin calls
   * `tools.registered`.
   */
  readonly registered?: (req: { after: string | null; limit: number }, ctx: PluginContext) => Promise<RegisteredPage>

  /** The views it adds to the management UI. Each id starts with `<name>.`. */
  readonly views?: readonly ViewDecl[]
  /** The kinds of item it presents, each opened as one of its views. */
  readonly presents?: readonly PresentedKind[]
  /** The ways it offers the link plugin to look at a link's target. */
  readonly looks?: readonly TargetLook[]
  /** The checks of what its items stand for outside the library, which the kernel runs for it. */
  readonly probes?: readonly ProbeDecl[]
  readonly onView?: (req: ViewRequest, ctx: PluginContext) => Promise<ViewAnswer>
  /**
   * What it knows about one library path, as one section of the kernel's item panel: onInspect's
   * counterpart in the UI. `panel`: the panel's parameters, where its long lists' pages stand
   * (`pagingOf` with a `name` of its own and target `panel`), and how many rows a page holds.
   */
  readonly onItemView?: (path: LibraryPath, ctx: PluginContext, panel?: { params: Record<string, string>; size: number }) => Promise<ItemSection | null>
  /** The absolute path of the directory its `custom` blocks' pages and `component` blocks' modules are in, such as `ui/` beside its `index.js`. */
  readonly ui?: string
}

export type PluginTable = ReadonlyMap<string, Plugin> & { readonly libraryDefaults?: readonly PluginName[] }

/**
 * A kind of item a plugin presents: a bundle whose name ends with `suffix`, such as `.link`. Listings
 * show it with `icon`; opening it shows the plugin's view `view` with the parameter `path`, and the item
 * panel puts the plugin's own section first, in place of the bundle's first level. `add`: the actions
 * that add one in the folder `dir` (null: the root), beside the files page's own.
 */
/**
 * What one run of a probe found: the thing the item stands for can be reached, or it cannot and
 * `problem` says why. `lasting`: the failure stays until someone acts, such as a folder that is gone;
 * not a passing one, such as a network error.
 */
export type ProbeResult = { ok: true } | { ok: false; problem: string; lasting?: boolean }

/**
 * A check of what an item stands for outside the library, such as whether a link's target can still be
 * reached, which a plugin declares and the kernel runs for it (ARCHITECTURE.md「探针」). The kernel runs
 * it in the background of a long-lived process (the management UI's server), for an item someone is
 * looking at (its panel, or the page a plugin presents it with), at most once per `every` seconds (600
 * when not given), a few at a time, each for at most 20 seconds; nothing waits for it. `applies`: which
 * items it is for, by their path alone. `patience`: how many days a failure that is not lasting goes on
 * before the home page asks the owner whether to archive the item (7 when not given); a lasting failure
 * is asked about at once.
 */
export type ProbeDecl = {
  readonly name: string
  readonly applies: (path: LibraryPath) => boolean
  readonly run: (path: LibraryPath, ctx: PluginContext) => Promise<ProbeResult>
  readonly every?: number
  readonly patience?: number
}

/**
 * What the kernel keeps on this machine of one probe of one item: when it last ran and what it found,
 * when it last found the item reachable, and since when and how many times in a row it has failed.
 */
export type Probed = { name: string; at: Instant; ok: boolean; problem: string | null; lasting: boolean; lastOk: Instant | null; failingSince: Instant | null; failures: number }

/**
 * What one look at a link's target found: the state the next look is compared with, or null when the
 * look failed and `problem` says why; the target's title, when it has one; a few facts for people.
 */
export type TargetSeen = { state: string | null; title: string | null; problem?: string; facts?: Readonly<Record<string, string | number>> }

/**
 * A way to look at a link's target outside the library, which a plugin offers the link plugin, such as
 * one site's API or a repository: `accepts` says whether it looks at a target written so; `look` says
 * what the target is now. The link plugin asks the enabled plugins' looks, in configuration order,
 * before its own (web pages and local folders); `say link <path> <target> --look <plugin>.<name>`
 * names one. A look that throws is a look that failed.
 */
export type TargetLook = { readonly name: string; readonly title: string; accepts(target: string): boolean; look(target: string, ctx: PluginContext): Promise<TargetSeen> }

/**
 * What an item is as a site, for a plugin that publishes items: `dir`, the directory inside the item
 * whose files, as they are, the site serves; or `none`, with why it is no site, in a sentence for people.
 */
export type ItemSite = { readonly kind: 'site'; readonly dir: string } | { readonly kind: 'none'; readonly why: string }

export type PresentedKind = {
  readonly suffix: string
  readonly icon: IconName
  readonly view: string
  /**
   * The subdirectory of this bundle holding authored pages and their assets, which a component shows in
   * a sandboxed frame from the read-only address `host.webRoot` gives (`@pneuma-base/sdk/component`).
   */
  readonly webRoot?: string
  readonly add?: (dir: LibraryPath | null) => Action[]
  /**
   * The absolute path of a file on this machine, outside the library, that the item at `path` points at
   * as `file` (a path inside what it points at, such as a folder link's target), for the page to show;
   * null when it points at no such file. The page reads it only through this answer.
   */
  readonly file?: (path: LibraryPath, file: string, ctx: PluginContext) => Promise<string | null>
  /** The item drawn alone and small, as the desk panel draws it; null when it has nothing to say. */
  readonly card?: (path: LibraryPath, ctx: PluginContext) => Promise<ItemCard | null>
  /**
   * The item at `path` as a site, for a plugin that publishes items (`PluginTools.site`), such as a
   * directory of the item that holds its pages packed for a host. Without it, the item's site is its files as they are.
   */
  readonly site?: (path: LibraryPath, ctx: PluginContext) => Promise<ItemSite>
  /**
   * One sentence on what deleting one of these deletes, when what it stands for stays where it is, such
   * as a link's web page or folder. The page says it before the owner confirms `delete`; without it, the
   * page says the item is deleted for good.
   */
  readonly deletes?: string
  /** How the plugin's own components draw one of these where the host shows it, not a view of the plugin: the desk panel. */
  readonly preview?: PresentedPreview
}

/**
 * An item drawn by the plugin's own components where the host shows it (the desk panel): `web`, an ES
 * module in the plugin's `ui` directory with the `mount` of `@pneuma-base/sdk/component`; `mac`, a
 * compiled `.bundle` in `ui` for the Mac app's desk panel, which falls back to `web` without it.
 * `data(path, ctx)` is what both draw from; null when this item cannot be drawn so, and the host then
 * draws its card. It is the host's, never written to the item.
 */
export type PresentedPreview = {
  readonly web: string
  readonly mac?: string
  readonly data: (path: LibraryPath, ctx: PluginContext) => Promise<unknown>
}

/**
 * A presented item as one small card: `title` names it; `shows`, a file inside it, is drawn in its place;
 * `opens`, the place outside the library it points at (an http or https address, or a folder of this
 * machine), is what its default application opens instead of the item. `picture`, a file inside it
 * whose thumbnail stands for it where it is drawn small (a tile, a row's thumbnail), on every page that
 * lists it: an image, or a page or document the Mac app's thumbnail draws; `icon`, an image file inside
 * it, stands for it when it has no picture; `about` says in a sentence or two what it is.
 */
export type ItemCard = { title: string; shows: LibraryPath | null; opens: string | null; picture?: LibraryPath; icon?: LibraryPath; about?: string }

// ---- the viewer face: read-only, sends no event ----
// A view is a page the management UI shows: typed blocks, rendered without knowing which plugin
// gave them. Changes from the UI go through the two faces above, never through a view.

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info'
/** `tip`: why the mark is there, such as what could not be reached: the tag's tooltip and accessible description. */
export type Tag = { text: string; tone: Tone; tip?: string }
/**
 * Where a click goes: another view, opened in the main area or the side panel. `over`, on a panel link:
 * the page the main area shows while the panel opens the link, the one that lists what it opens, so
 * that its row there is the selected one; `row`, that row's key, when more than one row there links
 * to the same view. For links followed from outside the page, such as the desktop panel's.
 */
export type Link = { view: string; params: Record<string, string>; target: 'main' | 'panel'; over?: { view: string; params: Record<string, string>; row?: string } }
/**
 * Who did something, where a block says who: an agent, with the name of the grant it used, or the
 * owner. `id`: their key (`ActorId`); the page draws the person at this machine (`ME`) with the name and
 * picture set for them. The page draws an agent as its product's mark.
 */
export type ActorMark = { kind: 'agent' | 'owner'; name: string; grant?: string; id?: ActorId }
/**
 * `at`: the cell is a moment. The page shows it in the viewer's local time, short, with the whole
 * time on hover; `text` is what a reader without a clock shows. `icon`: one of `ICON_NAMES`, shown
 * before the text, such as `folder`, `file` or `package` for a bundle. `href`: an outside address the
 * cell opens in a new tab; only http and https are links. `copy`: a button that copies `href`, else
 * `text`. `actor`: the cell says who; the page draws the mark before `text`, which is the name.
 * `normal`: the value is the usual state, such as an item being as recorded. The page leaves it out
 * (a table column whose every cell is normal steps aside, a field with a normal value is not shown),
 * so only a departure from it catches the eye; the text form still prints it. `reopen`: the cell names
 * a scene whose conversation is on this machine; in the Mac app the page offers to open it again
 * beside the cell. `local`: `text` is an absolute path on the machine the views run on, such as where
 * the library is kept; the page shows its last part, the whole in its tooltip, a way to copy it, and
 * in the Mac app a way to show it in Finder. The text form prints the whole path.
 */
export type Cell = { text: string; mono?: boolean; muted?: boolean; tag?: Tag; link?: Link; at?: Instant; icon?: IconName; href?: string; copy?: true; actor?: ActorMark; normal?: true; reopen?: Reopen; sessionSource?: string; download?: LibraryPath; local?: true }

/**
 * How the Mac app opens a scene's conversation again on this machine, the first way it can: `url`,
 * when an application of this machine handles it; `run`, a command run in the default terminal in
 * `cwd`; `reveal`, the conversation's file shown in Finder. Paths are absolute. Given only while the
 * file is on this machine, as the product's rule in the kernel's products table says.
 */
export type Reopen = { url: string | null; run: { command: string; cwd: string } | null; reveal: string }

/**
 * The place of the library a table row stands for, so the page can treat the row as a file: select
 * it, preview, open and drag it, draw it as a tile. `kind`: a file, a directory item, a folder with
 * something registered in it (`open`), a folder with nothing registered in it (`closed`). `token`:
 * storage's state token, which the page keeps only as the key of what it made of the file, such as
 * a thumbnail. `elsewhere`: only a placeholder is on this machine. `opens`: where opening the row's
 * item goes, when a plugin presents its kind; `card`: that plugin's card of it, where the item is drawn
 * alone (the desk panel). `unseen`: 未读, an agent added the item and the owner has not opened it since;
 * opening it is the owner's `inspect` of it, which reads it.
 */
export type RowPlace = { path: LibraryPath; kind: 'file' | 'bundle' | 'open' | 'closed'; token: string | null; elsewhere?: true; opens?: Link; card?: ItemCard; unseen?: true }

/** What a table that lists places can be sorted by. */
export type SortKey = 'name' | 'modified' | 'kind' | 'size'

/** One folder of a path bar: its name and the link that shows it. */
export type Crumb = { label: string; link: Link }

/**
 * What a button does: one verb of the agent face, or one owner command. Strings may hold `{input}`,
 * replaced by that input's value. A `multiple` input's values, one per line, replace a list element
 * that is exactly `{input}`, one element each. An input left empty gives an empty string, which the
 * faces take as not given. An owner call's `stdin` is what the command reads as its standard input,
 * such as the value `secret set` keeps; it is never part of the event.
 */
export type Call =
  | { [V in Verb]: { face: 'agent'; verb: V; request: Parameters<AgentFace[V]>[0] } }[Verb]
  | { face: 'owner'; command: string; args: OwnerArgs; stdin?: string }
/**
 * `pattern`: a regular expression a filled value must match whole, each line of a `multiple` one;
 * `hint` says what fits. `secret`: the value is typed hidden, as a password is. `when`: the input is
 * shown only while the value of each named input is one of `is`; hidden, it is sent empty, which is
 * not given.
 */
export type ActionInput = {
  name: string
  label: string
  placeholder: string | null
  value: string | null
  options: { value: string; label: string }[] | null
  multiple?: boolean
  pattern?: string
  hint?: string
  secret?: true
  when?: readonly InputShown[]
  pick?: InputPick
}
/**
 * What an input's value names, so the page offers a way to pick it rather than type it. In the library:
 * `folder`, a folder, `''` its root; `place`, where an item goes, a folder and a name, `<folder>/<name>`;
 * `item`, an item or a folder, one per line when `multiple`. On this machine, by its absolute path:
 * `local-folder`, `local-file`; the app picks it with the system's panel, a browser types it. `date`, a
 * day, `YYYY-MM-DD`. The text form and the command line take the same value typed.
 */
export type InputPick = 'folder' | 'place' | 'item' | 'local-folder' | 'local-file' | 'date'
/** A condition on another input of the same action: its value is one of `is`. */
export type InputShown = { readonly input: string; readonly is: readonly string[] }
/**
 * `confirm`: a question the person answers before the call; the answer is the in-person confirmation a
 * destructive command needs.
 *
 * How the page draws it, in the region it stands in (a page's or a section's head, a row): `as`
 * `primary`, the region's one main action, a filled button; `icon`, a button that is only its `icon`,
 * the label its tooltip; `menu`, an entry of the region's 「···」 menu; `inline`, for an action of one
 * text input, the input written in place (in a timeline, the line where one more entry is written),
 * run with Enter. Left out, the first such action of a region is a quiet text button and the rest go
 * to the menu; a `danger` one always goes to the menu. `icon`: one of `ICON_NAMES`, before the label
 * or alone. `key`: one letter that runs it while its region holds the focus, named in its tooltip and
 * menu entry. The text form prints every action as its command, wherever the page draws it.
 *
 * `save`: the owner command writes a file at the input `input`, which the page then does not ask for:
 * it hands the person the file instead, named `name` (with `{input}` filled as in the call), as a
 * download in a browser and through the save panel in the app.
 */
export type Action = {
  label: string
  tone: 'default' | 'danger'
  confirm: string | null
  inputs: ActionInput[]
  call: Call
  as?: 'primary' | 'icon' | 'menu' | 'inline'
  icon?: IconName
  key?: string
  save?: { input: string; name: string }
}

/**
 * `group`: rows with the same group stand together under it as a heading, in the order of the first
 * row of each, so a long prefix they share, such as their folder, is said once; the cells then hold
 * only what comes after it. A row with a link shows its actions while the pointer or the focus is on it.
 * `place`: the place of the library the row stands for.
 */
export type TableRow = { key: string; cells: Record<string, Cell>; link: Link | null; actions: Action[]; group?: string; place?: RowPlace }
/**
 * Where one page of a long list stands: `first`, the place of its first row counted from 1, and
 * `shown`, how many rows it shows; `total`, how many rows the whole list has, or with `atLeast` how
 * many at least; the pages before and after it, null at either end. The sdk's `pagingOf` makes it
 * from the view's parameters.
 */
export type Paging = { first: number; shown: number; total: number; atLeast?: true; prev: Link | null; next: Link | null }
/** An `optional` column steps aside, the last one first, when the table has no room to show every column whole. */
export type TableColumn = { key: string; label: string; optional?: boolean }

/**
 * The kinds of act a feed row draws as an icon instead of a word: an agent's on the content (an item
 * generated, an item imported from outside, new content, a move, archived, taken back from the
 * archive, a note or a decision written about something, the task a session says it is on, sources
 * added to an item, an item gone with the archive it was in, a command run, a request to the owner),
 * and what an owner command did (`OwnerAct`).
 */
export const FEED_ACTS = [
  'generated',
  'imported',
  'changed',
  'moved',
  'archived',
  'restored',
  'note',
  'decision',
  'task',
  'basis',
  'removed',
  'command',
  'request',
  'created',
  'on',
  'off',
  'connected',
  'disconnected',
  'granted',
  'revoked',
  'installed',
  'uninstalled',
  'set',
  'synced',
  'exported',
  'declined',
  'hidden',
  'shown',
] as const
export type FeedAct = (typeof FEED_ACTS)[number]
/**
 * Something that happened, as a feed tells it: when, who, one sentence, a grey line of `meta`, and
 * `whose` act it was, where that says something: an agent's on its own, the owner's, one the owner
 * approved at an agent's request, or one the app only observed. It carries one quiet `action`, such
 * as the one that undoes it, or `settled`, a grey word saying how it ended, such as that it was taken
 * back; not both. A row with a `link` opens it.
 *
 * `act`, `path` and `note` say the same row in parts, so a page can say less: the kind of act, the
 * library path of the item it is about (for an owner command, what it was done to, as given), and
 * the words the actor wrote with it (a put's note, the text
 * of a note or a decision, the task a session says it is on). With `act`, the page draws the act as an
 * icon and the item as its name, its folder grey beside it, and the note, when there is one, as the
 * row's second line in place of `meta`; with no `path` the note is the row's line. `name`: in place of
 * `path`, what the row is about when that is no library path, said whole, such as what a request asks
 * for (启用插件 · 同步). `title`: the title of the item at `path` when a plugin presents it, drawn in
 * place of its file name. `place`: where that item is now, as a table row's, so the page can draw its
 * thumbnail beside the row; `icon`: the icon of its kind, when a plugin presents it. `via`: how the
 * owner brought the item, for the row of its import, so the page can draw the owner's act. `text` stays the whole sentence: in the row's tooltip, in the text form and
 * wherever the parts are not drawn.
 */
export type FeedRow = {
  key: string
  at: Instant
  actor: ActorMark | string
  text: string
  meta: Cell[]
  whose?: 'agent' | 'owner' | 'approved' | 'observed'
  action?: Action
  settled?: string
  link: Link | null
  act?: FeedAct
  path?: LibraryPath
  name?: string
  title?: string
  note?: string
  place?: RowPlace
  icon?: IconName
  via?: OwnerVia
}
/**
 * Rows under a heading, such as a day or a scene; `link` opens what the heading names; `reopen`, the
 * scene's conversation, as a cell's. `groups`: headings of their own under this one, in place of its
 * rows, which are then empty, such as a day's scenes; one level deep. `day`: the heading is a day, so
 * the moments under it are clock times.
 */
export type FeedGroup = { title: string; count: number | null; link?: Link; rows: FeedRow[]; reopen?: Reopen; sessionSource?: string; groups?: FeedGroup[]; day?: true }
/**
 * One row of a list: its cell, a grey `note` under it, and its actions. `about`: what the row is, said
 * whole, shown on demand beside the cell, as a section's. `toggle`: the row is a setting that is on or
 * off, drawn as a switch at its end; turning it runs `action`, which turns it the other way (asking its
 * `confirm` first), so `action` is the one for the state it is not in. The text form prints the state
 * and the action's command. `aside`: a second cell at the row's end, before its actions and switch, on
 * one line, cut in the middle when it does not fit, such as an item's address.
 */
export type ListItem = { cell: Cell; note: string | null; actions: Action[]; about?: string; toggle?: { on: boolean; action: Action }; aside?: Cell }
/** One figure: a label, a number or a short text, and a grey sentence about it. */
export type Stat = { label: string; value: string; note: string | null }
/** The most series a chart draws: each takes the next colour of one small palette, the same in every chart. */
export const CHART_SERIES_MAX = 4
/** One series of a chart: its name, and one value for each of the chart's `x` labels. */
export type ChartSeries = { label: string; values: number[] }
/** A folder of a tree: the value its selection gives the view's parameter, and how many items it holds. */
export type TreeNode = { value: string; label: string; count: number | null; children: TreeNode[] }
/**
 * Something only the owner can settle: who raises it, a plugin's name or an actor; `text`, the whole of
 * it in one sentence, a question or a statement; `command`, a command line it is about, exactly as it
 * would run; the library path it is `about`, which opens its panel; the answers, each an action, and
 * which of them is the `suggested` one, by its place in `actions`. The text form prints `text`,
 * `command` and every answer as its command.
 *
 * The page says it in parts, with less. The head is who raises it, as its mark and name, or `name`,
 * what it is about when that names it better, such as a folder nobody registered (a plugin's ask about a
 * place with no `name` is headed by the place); `kind`, what kind of ask in two to four characters
 * where the name does not say it (请求连接); `code`, what the owner compares, such as a pairing's code,
 * set apart. Under it `why`, the asker's reason in its own words. Then, grey, `note`: in the product's
 * words, what the suggested answer does (启用插件 · 同步) or how things stand (未登记 · 3 个文件), with
 * `more`, what else it does, said whole, behind ⓘ. An ask with none of these parts is headed by who
 * raises it, `text` under it. The suggested answer, else the first, is the one main button; the first
 * other one not marked `menu` nor dangerous, the refusal, a quiet button beside it; the rest in 「···」.
 * `text` and `command` are in the tooltip, never on the card.
 */
export type Ask = {
  /** Opens the page on which the owner can make this choice. Following it does not answer the ask. */
  open?: { label: string; link: Link }
  key: string
  by: string | ActorMark
  text: string
  command?: string
  about: LibraryPath | null
  actions: Action[]
  suggested?: number
  name?: Cell
  kind?: string
  code?: string
  why?: string
  note?: string
  more?: string
}
/** What `onAsks` answers: an ask without naming its plugin, which the kernel stamps as `by`. */
export type PluginAsk = Omit<Ask, 'by'>
/**
 * One step of getting started with the library. One not `done` shows its `blocks`, what to do right
 * there; a done one folds into its title and `summary`, one line, and opens again when clicked.
 */
export type Step = { key: string; title: string; done: boolean; summary: string | null; blocks: Block[] }

/**
 * A section with `collapse` can be folded by the viewer; the value is how it starts. `about`: what the
 * section is for, for someone new to it, shown on demand beside its title; `note` is what it says now.
 * `normal`: nothing in it needs the person now, such as no question waiting; the page leaves the
 * section out and the text form prints it. A section of the item panel carries `plugin`, the plugin
 * whose part it is, stamped by the kernel. `fields` with `line`: values that explain themselves, such
 * as who, when and in which scene, said as one line without their labels, which stay in the text form
 * and in each value's tooltip. `actions` with `head`: what can be done with what the whole page
 * shows, drawn in its head beside the title. `preview`: the file at `path` drawn as it is; with `file`, the file
 * that the item at `path` points at outside the library, by its path there, as the plugin presenting the item
 * resolves it (`PresentedKind.file`). `embed`: an outside http or https page in a sandboxed frame. `custom`: a page of the plugin's own, `entry`
 * relative to its `ui` directory, sent `data` and the names of `actions`, which it may ask to run;
 * `text` says in words what the frame shows, for the command line, screen readers and the page
 * that failed to load; `plugin` is stamped by the kernel. `component`: the plugin's own ES module drawn in the
 * page itself, not in a frame (`@pneuma-base/sdk/component`), `module` relative to its `ui` directory,
 * mounted with `data`; `text` as for `custom`; `path`, the item it draws, when it draws one, gives it the
 * item's web root (`PresentedKind.webRoot`); `height`, the room it starts with before it has drawn; `plugin` is stamped by the kernel. `feed`, `asks`: `empty` is the one grey
 * sentence shown when there is nothing. `tree`: choosing a folder sets the view's parameter `param`
 * to its value and shows the view again, as a filter does; `selected` is the value it has now.
 * `steps`: the steps of getting started, each with its own blocks, checked as a section's are.
 * `drop`: where the owner imports files. In the Mac app it is an area files and folders are dropped
 * on, or chosen from, and they are put into the library folder `to` as imported by the owner;
 * elsewhere the page cannot take a dropped file, and it offers `action`, which puts a file of this
 * machine by its path. The text form prints `command`, which does the same in a terminal.
 * `chart`: a few numbers over time, as `form` bars side by side, bars stacked, or lines, with one
 * axis in `unit` (such as 样 or 次); `text` is the one sentence that says what it shows, the chart's
 * caption on the page; `show` prints the sentence and a table of the numbers. At most
 * `CHART_SERIES_MAX` series, each with a value for every `x` label; stacked values are not negative.
 * `timeline`: an entry's `actor`, who did it, is drawn as its mark on the line, the text form prints the name.
 * `page` on a table, a list, a timeline or a feed: its rows are one page of a longer list, the page
 * drawn under them with the total and the way to the pages before and after.
 * A table whose rows carry places: `sorted`, how it is sorted now; it sorts again by the view's
 * parameter `sort` (a `SortKey`, with a leading `-` for the reverse), and its columns named like a
 * `SortKey` sort by it. `each`: what can be done with any of its items (places of kind `file` or
 * `bundle`), said once for all of them:
 * `actions`, in which `{path}` is the place and `{in}` its folder with a slash (empty at the root);
 * `rename`, an action whose one input `name` is written in place over the row's name.
 */
export type Block =
  | { kind: 'section'; title: string; note: string | null; count: number | null; blocks: Block[]; actions: Action[]; collapse?: 'open' | 'closed'; plugin?: PluginName; about?: string; normal?: true }
  | { kind: 'table'; columns: TableColumn[]; rows: TableRow[]; empty: string; page?: Paging; sorted?: { by: SortKey; desc: boolean }; each?: { actions: Action[]; rename: Action | null } }
  | { kind: 'fields'; fields: { label: string; value: Cell }[]; line?: true }
  | { kind: 'list'; items: ListItem[]; page?: Paging }
  | { kind: 'timeline'; entries: { at: Instant; title: Cell; lines: string[]; tag: Tag | null; actions?: Action[]; actor?: ActorMark | string }[]; page?: Paging }
  | { kind: 'text'; text: string; tone: Tone }
  | { kind: 'preview'; path: LibraryPath; file?: string }
  | { kind: 'actions'; actions: Action[]; head?: true }
  | { kind: 'empty'; title: string; hint: string | null }
  | { kind: 'embed'; url: string; title: string; height: number }
  | { kind: 'custom'; entry: string; height: number; text: string; data: unknown; actions: Record<string, Action>; plugin?: PluginName }
  | { kind: 'component'; module: string; data: unknown; text: string; path?: LibraryPath; height?: number; plugin?: PluginName }
  | { kind: 'feed'; groups: FeedGroup[]; empty: string; page?: Paging }
  | { kind: 'stats'; stats: Stat[] }
  | { kind: 'view-tabs'; label: string; selected: string; tabs: { key: string; label: string; link: Link; counterpart?: Link }[] }
  | { kind: 'tree'; param: string; selected: string; nodes: TreeNode[] }
  | { kind: 'asks'; asks: Ask[]; empty: string }
  | { kind: 'steps'; steps: Step[] }
  | { kind: 'drop'; to: string; command: string; action: Action }
  | { kind: 'profile'; name: string | null; picture: boolean; actions: ProfileActions }
  | { kind: 'chart'; form: 'bars' | 'stacked' | 'line'; text: string; unit: string; x: string[]; series: ChartSeries[] }

/**
 * What changes the owner as this machine's pages show them (the `profile` block, 设置 › 名称和头像), each
 * run with its one input filled: `setName` (`name`), `resetName` (back to 我, null while it is),
 * `setPicture` (`avatar`, a picture of this machine) and `removePicture` (back to the outline, null while
 * there is no picture). The page draws the picture with a button that picks one and the name as a field,
 * kept when it is left.
 */
export type ProfileActions = { setName: Action; resetName: Action | null; setPicture: Action; removePicture: Action | null }

/** `count`: how many items the view shows with this option, given by its answer. */
export type FilterOption = { value: string; label: string; count?: number }
/**
 * A filter of the page's head. The page shows its options as tabs, an option counted 0 left out
 * unless chosen, and `label` only to screen readers and the text form; `as` `menu` makes it one
 * button that opens the options, for a choice among many, such as which agent. A search filter
 * submits free text as the named view parameter. Its value can be shared in the page address.
 */
export type ViewFilter = { name: string; label: string; default: string } & (
  | { as?: 'tabs' | 'menu'; options: FilterOption[] }
  | { as: 'search' }
)
/**
 * `icon` is one of `ICON_NAMES`. A view with `nav` false is reached only through links, as a detail.
 * `ownerOnly`: a page of management, refused in an agent's session as an owner-only command is.
 * `home`: the view is also a part of the home page: its blocks stand there, after what waits on the
 * owner, in configuration order. `desk`: the view is also a part of the desktop panel, the Mac app's
 * panel on the desktop: its blocks stand there, in configuration order. `with`: the id of the view
 * whose entry in the navigation this one shares, such as the statistics of the activity: it leaves the
 * navigation, and the head of each view of the entry switches between them; while that view is not
 * there, it has an entry of its own.
 */
export type ViewDecl = { id: string; title: string; icon: IconName; nav: boolean; filters: ViewFilter[]; ownerOnly?: boolean; home?: boolean; desk?: boolean; with?: string }
/** A view as the library lists it, with who gives it. */
export type ListedView = ViewDecl & { by: PluginName | 'kernel' }
/** `size`: how many rows a page of a long list holds, as the face asks: `PAGE_ROWS` on the page, `TEXT_ROWS` in the text form; absent, `PAGE_ROWS`. */
export type ViewRequest = { view: string; params: Record<string, string>; size?: number }
/**
 * `refresh`: seconds after which the page asks again, at least 5: for a view showing state from
 * outside the library, or one whose content changes with the clock. A view runs on the machine of
 * the viewer's server, in its time zone; a cell's `at` is shown in the browser's. `filters`: the
 * options of declared filters as this answer sees them, such as the agents there are, with counts.
 * `open`: what the page shows in the detail panel when it opens with the panel closed and the window
 * has room for both, such as a list's first row; a panel link. The text form leaves it out.
 * `trail`: the folders from the library's root to the one the page shows, the last being it; the page
 * draws them as a path bar in place of the title and the subtitle.
 */
export type ViewAnswer = { title: string; subtitle: string | null; blocks: Block[]; refresh?: number; filters?: { name: string; options: FilterOption[] }[]; open?: Link; trail?: Crumb[] }
export type ViewResult =
  /** `icon`: the kernel's item panel gives the icon of what it shows, instead of the view's. */
  | ({ outcome: 'shown' } & ViewAnswer & { problems: PluginProblem[]; icon?: IconName })
  | { outcome: 'no-such-view'; problems: PluginProblem[] }
  | { outcome: 'refused'; reason: 'agent-session'; text: string; problems: PluginProblem[] }
/** Every view of a library: the plugins' first, in configuration order, then the kernel's. */
export type ViewList = { views: ListedView[]; problems: PluginProblem[] }
/** A plugin's part of the item panel: its own section title and blocks, and `actions` for the item, which stand in the panel's bottom row. */
export type ItemSection = { title: string; blocks: Block[]; actions?: Action[] }
