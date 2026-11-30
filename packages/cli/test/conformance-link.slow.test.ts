// The built-in link plugin passes every conformance check.
import { it } from 'vitest'
import { passesEveryCheck } from './conformance-builtins.js'

it('the link plugin passes every conformance check', () => passesEveryCheck('link'))
