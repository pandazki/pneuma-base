import type { Actor, Fingerprint, Instant, LibraryPath } from './types.js'

export type OriginRef = { namespace: string; id: string; scope?: string }
export type OriginEvidence = { ref: OriginRef; evidence: 'detected' | 'reported' | 'legacy' }

export type Provenance =
  | { kind: 'user-uploaded' }
  | { kind: 'unknown' }
  | {
      kind: 'agent-generated'
      creationId: string
      at: Instant
      actor: Actor
      scene: string
      machine: string
      cwd: string
      references: OriginRef[]
      claims: OriginEvidence[]
      note: string | null
      from: LibraryPath[]
      outside: string[]
    }

export type ProvenanceVersion = { id: string; at: Instant; token: string; fingerprint: Fingerprint | null; provenance: Provenance }

export function isOriginRef(value: unknown): value is OriginRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const text = (s: unknown) => typeof s === 'string' && s.trim().length > 0 && s.length <= 512 && !Array.from(s).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
  return 'namespace' in value && typeof value.namespace === 'string' && /^[a-z][a-z0-9.-]*(?:\/[a-z][a-z0-9.-]*)*$/.test(value.namespace) && value.namespace.length <= 128 &&
    'id' in value && text(value.id) && (!('scope' in value) || text(value.scope)) && Object.keys(value).every((key) => ['namespace', 'id', 'scope'].includes(key))
}
