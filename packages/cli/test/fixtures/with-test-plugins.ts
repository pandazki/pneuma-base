// The command line's built-in table with the test-only plugins added.
import { builtinPlugins } from '../../dist/plugins.js'
import { asker, pager, recorder, thrower } from './test-plugins.ts'

export const table = new Map([...builtinPlugins, [recorder.name, recorder], [thrower.name, thrower], [pager.name, pager], [asker.name, asker]])
