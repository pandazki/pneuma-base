# Pneuma Base

English · [简体中文](README.zh-CN.md)

Pneuma Base is a library that you share with your own agents. The library is an ordinary folder. It holds what you import and the items your agents generate, and each item records the session it came from and the items it is based on. You manage the library in the Mac app. Your agents read and write it through the command line or MCP.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
  <img src="docs/assets/home-light.png" width="900" alt="Home: Pending holds a connection request from Gemini CLI with its pairing code, a request from Codex to enable the sync plugin, and the unregistered folder brand/exports/, each with one main button. Recent activity, newest first, lists what Codex, Cursor, voice-notes, and Claude Code did today and yesterday.">
</picture>

The pictures in this README show the app with its language set to Chinese. In English and Japanese, the app has the same layout.

## Get the app

There is no release yet. Build the app from this repository, as described in [Build from source](#build-from-source). It runs on Apple silicon Macs only. The app includes its own Node and command line, so you do not need to install anything else.

The app is not signed with a developer certificate and is not notarized by Apple. When someone opens it from a zip for the first time, macOS blocks it. The steps to open it are in [`app/README.md`, 「发给别人」](app/README.md#发给别人).

## Your first five minutes

1. **Choose a folder.** Open the app and choose a folder. The folder becomes your library. The main window opens on Home, with the three steps of **Quick start** at the top. The app stays in the menu bar. Click its icon to open a panel with what is pending and the recent activity.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tray-dark.png">
     <img src="docs/assets/tray-light.png" width="340" alt="The menu bar panel: three pending items of the library Studio, each with two lines and its answer buttons, and the agents' recent activity below them.">
   </picture>

   The app speaks English, 日本語, and 简体中文. Choose one in **Settings › Language**. The default follows the system. The pages, the menus, the command line's answers, and the description that agents read all use this language, and a change takes effect without a restart.

2. **Connect an agent.** The first step of **Quick start** lists the agents found on this Mac: Claude Code, Codex, Cursor, and Claude Desktop. Click **Connect** for one. The app creates a grant for it and installs a skill in the folder where the agent reads skills. For an agent that does not read skills, the app registers the MCP server in the agent's configuration. Other agents can connect themselves. Send the sentence shown on Home to the agent ("Read http://127.0.0.1:7638/guide and connect to my Pneuma Base library."; the port is the one Home shows). The agent asks to connect. On Home, under **Pending**, check the pairing code and click **Allow**. Codex runs in a sandbox, so start it with the library as a writable folder: `codex --add-dir <library folder>`.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agents-dark.png">
     <img src="docs/assets/agents-light.png" width="900" alt="The Agents page: Claude Code, Codex, Cursor, and voice-notes are connected, each with how it is connected and its last access. Gemini CLI asks to connect, with a pairing code and Allow and Decline buttons.">
   </picture>

3. **Add material.** Drag files from Finder onto the window. They go into the library's `inbox/` and are recorded as imported by you. You can also copy files straight into the library folder in Finder. A few seconds later, the app registers them as imported by you.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/files-dark.png">
     <img src="docs/assets/files-light.png" width="900" alt="The Files page in icon view: thumbnails of the PDFs and pictures in the brand/ folder and two folders, with hero.png selected.">
   </picture>

4. **See what the agent did.** In a connected agent, say "Show me what is in my Pneuma Base library." The agent reads `PNEUMA-BASE.md` at the root of the library, sees the items you added, and goes on with its work. The items it generates also go into the library, with the items they are based on. **Recent activity** on Home lists what the agents did. Click a row to open that item. Its **Provenance** section shows where the item came from and what it is based on. **Pending** lists the decisions that are yours to make.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/library-dark.png">
     <img src="docs/assets/library-light.png" width="900" alt="The Library page with the panel of research/pricing-comparison.md open: Claude Code generated it while comparing Stripe and Paddle pricing, based on two imported pricing pages and one external basis. Its history holds the decision to use Paddle, and two websites refer to it.">
   </picture>

5. **Publish a website.** In **Settings**, enable **Deploy**. The Deploy page first asks where to publish. For a PneumaSpace installed on this Mac, click **Connect**. For another PneumaSpace, enter its address and account. You can also choose a local folder. After you connect, click **Publish item** and choose a website folder in the library. The site is published. Its row shows the address and a switch. Turn the switch off to unpublish the site. An agent can only declare that a folder is deployable. You decide whether it is published. The four deploy targets and the details of the Deploy page are in [`packages/plugin-deploy`](packages/plugin-deploy/README.md).

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/deploy-dark.png">
     <img src="docs/assets/deploy-light.png" width="900" alt="The Deploy page: connected to space.example.com, three websites published, each with its address and a switch, and sites/pricing pending publish.">
   </picture>

## Use the command line

Everything in the app has a command. In your own terminal, add `--library <library folder>`. To use the command line that comes with the app, turn on **Install command line tool** in the app's settings.

```sh
pneuma-base init ~/base                                    # make a folder a library
pneuma-base agent connect claude-code --library ~/base     # connect Claude Code
pneuma-base put ~/Downloads/report.pdf --to inbox/report.pdf --imported --library ~/base
pneuma-base show home --library ~/base                     # Home, printed as text
pneuma-base view ~/base                                    # the same management UI in a browser
pneuma-base --help --library ~/base                        # every command this library has
```

An agent calls the command line with its own grant, for example `pneuma-base @claude-code start "<task description>"`. An agent connected through MCP uses the tools of the same names. Agents use a few verbs: `start` begins a task, `find` searches, `inspect` looks at one item, `put` adds an item with its origin, `say` records something, `check` shows what changed, and `archive` archives. Commands that decide for the owner (enabling a plugin, creating a grant, publishing) are refused in an agent's session. The agent uses `ask` to request your approval instead. How the verbs and commands are designed is in [section 5 of `ARCHITECTURE.md`](ARCHITECTURE.md#5-内核).

The command line speaks the language of the Mac app, which it reads from `$PNEUMA_BASE_HOME/language`. Without the app, it follows the locale of your environment (`LANG`). To choose one language for a single command, set `PNEUMA_BASE_LANG` to `en`, `ja`, or `zh`.

## Build from source

You need Node 22.18 or later, pnpm, and the Rust toolchain, version 1.95 or later. `pnpm build` uses `cargo` to build the storage programs. Build on an Apple silicon Mac.

```sh
pnpm install
pnpm build                                   # the storage programs, the packages, and the management UI
app/build.sh --node <node from nodejs.org>   # the Mac app: app/dist/Pneuma Base.app; add --dist for a zip too
pnpm pack:dist                               # the command line's package files: dist-packages/
npm install --global ./dist-packages/pneuma-base-0.10.0.tgz
pneuma-base launcher install                 # point the local command that connected agents run at this command line
```

`app/build.sh` accepts only a Node from nodejs.org. [`app/README.md`](app/README.md) says why. After you change code, run `pnpm typecheck`, `pnpm lint`, and `pnpm test:changed`. [`TESTING.md`](TESTING.md) says what each test suite covers and when it runs. To add or change text the product shows, follow [`docs/translating.md`](docs/translating.md): the Chinese in the code is the source, and `pnpm lint` fails while a Japanese or English translation is missing.

## Documents

The documents other than this README are in Chinese.

| Document | For |
| --- | --- |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | People who change the code: how it is built and why |
| [`CONTEXT.md`](CONTEXT.md) | What the owner has decided |
| [`PLUGINS.md`](PLUGINS.md) | Plugin authors: the plugin standard |
| [`STORAGE.md`](STORAGE.md), [`PROVIDERS.md`](PROVIDERS.md) | Authors of storage providers: the storage contract, and how providers are packaged and installed |
| [`core/README.md`](core/README.md) | People who change the local folder provider `pneuma-base-core` |
| [`app/README.md`](app/README.md) | People who change the Mac app |
| [`packages/plugin-deploy/README.md`](packages/plugin-deploy/README.md) | People who use the deploy plugin |
| [`plugins/README.md`](plugins/README.md) | People who want to see example plugins |
| [`docs/translating.md`](docs/translating.md) | People who change the product's text or its translations |
| [`TESTING.md`](TESTING.md) | People who change this repository: the test suites |
| [`CHANGELOG.md`](CHANGELOG.md) | People who used an earlier build: what changed |
| [`docs/history/`](docs/history/README.md) | Early material written before the implementation |

## License

[MIT](LICENSE)

The icons of agent products in the management UI come from [lobe-icons](https://github.com/lobehub/lobe-icons) (MIT). The license text and the source are in [`packages/viewer/web/src/agents/NOTICE.md`](packages/viewer/web/src/agents/NOTICE.md). The names and icons of the products are trademarks of their owners.
