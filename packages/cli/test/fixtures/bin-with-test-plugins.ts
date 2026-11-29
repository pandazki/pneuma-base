// The real command line with the test-only plugins added to its built-in table, as a process.
import { main, processIo } from '../../dist/main.js'
import { table } from './with-test-plugins.ts'

process.exitCode = await main(process.argv.slice(2), table, processIo())
