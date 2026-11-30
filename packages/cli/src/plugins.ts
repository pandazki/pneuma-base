import type { PluginTable } from '@pneuma-base/kernel'
import { ledger } from '@pneuma-base/plugin-ledger'
import { version } from '@pneuma-base/plugin-version'
import { sync } from '@pneuma-base/plugin-sync'
import { deploy } from '@pneuma-base/plugin-deploy'
import { search } from '@pneuma-base/plugin-search'
import { linkPlugin } from '@pneuma-base/plugin-link'

/** The plugins this command line knows, by the name a library's configuration uses. */
export const builtinPlugins: PluginTable = new Map([[ledger.name, ledger], [version.name, version], [sync.name, sync], [deploy.name, deploy], [search.name, search], [linkPlugin.name, linkPlugin]])
