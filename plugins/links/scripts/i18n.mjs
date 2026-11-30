// npm run i18n [-- --source zh|ja|en]
import { syncProject } from '@pneuma-base/sdk/testkit'

const at = process.argv.indexOf('--source')
for (const line of await syncProject(process.cwd(), at === -1 ? undefined : process.argv[at + 1])) console.log(line)
