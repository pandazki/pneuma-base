// Writes src/locales/<language>.ts for the two languages the code is not written in: the keys the code
// says through tr, in the order it says them, the translations they had kept, a new key left ''.
// `npm test` fails while a key has no translation.
//   npm run i18n [-- --source zh|ja|en]   --source: the language the code is written in, by default the one src/locales/ leaves out
import { syncProject } from '@pneuma-base/sdk/testkit'

const at = process.argv.indexOf('--source')
for (const line of await syncProject(process.cwd(), at === -1 ? undefined : process.argv[at + 1])) console.log(line)
