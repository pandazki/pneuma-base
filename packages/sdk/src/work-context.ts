import type { Provenance } from './provenance.js'
import type { Fingerprint, LibraryPath } from './types.js'

export type WorkSubject = { kind: 'scene'; id: string } | { kind: 'item'; path: LibraryPath; at?: string }

/** Evidence for this subject. A retained copy lives inside the reporting plugin's own record place. */
export type WorkContext = {
  paths: LibraryPath[]
  provenance?: Provenance
  evidence?: string[]
  token?: string
  retained?: string
  fingerprint?: Fingerprint
}
