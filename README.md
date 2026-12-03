# Pneuma Base

English · [简体中文](README.zh-CN.md)

Pneuma Base is a library you share with your agents. It is an ordinary folder: what you import and what your agents generate go in it, and each item records the session it came from and what it is based on. You manage it in the Mac app. Agents use it through the command line or MCP.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/home-dark.png">
  <img src="docs/assets/en/home-light.png" width="900" alt="Home: three pending items and the agents' recent activity.">
</picture>

## Get the app

The app runs on Apple silicon Macs with macOS 14 or later, and includes its own Node and command line. Download `Pneuma-Base-<version>-arm64.zip` from the [Releases page](https://github.com/pandazki/pneuma-base/releases), double-click it to unpack it, and move **Pneuma Base** to the Applications folder.

The app is not signed with a Developer ID or notarized by Apple, so macOS blocks it the first time you open it:

- **macOS 15 and later:** Double-click the app, then click **Done** in the message. Choose **Apple menu › System Settings**, click **Privacy & Security**, scroll down to **Security**, and click **Open Anyway**. The button is there for about an hour after you try to open the app. Enter your login password and click **OK**. Open the app again and confirm.
- **macOS 14:** In Finder, Control-click the app, choose **Open**, then click **Open**.

After that, the app opens with a double-click. To use the command line without the app, install it from the release's package file: `npm install --global ./pneuma-base-<version>.tgz` (Node 22.18 or later). You can also build the app from this repository ([Build from source](#build-from-source)).

## Your first five minutes

1. **Choose a folder.** Open the app and choose a folder. It becomes your library. The app stays in the menu bar, where a panel shows what is pending. The app speaks English, 日本語, and 简体中文: choose in **Settings › Language**.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/tray-dark.png">
     <img src="docs/assets/en/tray-light.png" width="340" alt="The menu bar panel: pending items and recent activity.">
   </picture>

2. **Connect an agent.** **Quick start** on Home lists the agents found on this Mac: Claude Code, Codex, Cursor, and Claude Desktop. Click **Connect**. Any other agent can connect itself: send it the sentence shown on Home, then click **Allow** under **Pending**. Start Codex with `codex --add-dir <library folder>`, because it runs in a sandbox.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/agents-dark.png">
     <img src="docs/assets/en/agents-light.png" width="900" alt="The Agents page: four connected agents, and one asking to connect with a pairing code.">
   </picture>

3. **Add material.** Drag files onto the window, or copy them into the library folder in Finder. Either way they are recorded as imported by you.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/files-dark.png">
     <img src="docs/assets/en/files-light.png" width="900" alt="The Files page in icon view.">
   </picture>

4. **See what the agent did.** Ask a connected agent: "Show me what is in my Pneuma Base library." What it generates goes into the library with what it is based on. **Recent activity** on Home lists it, and an item's **Provenance** shows where it came from.

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/library-dark.png">
     <img src="docs/assets/en/library-light.png" width="900" alt="The Library page with an item's provenance open.">
   </picture>

5. **Publish a website.** Enable **Deploy** in **Settings**, connect a PneumaSpace or a local folder, and click **Publish item**. The switch on each row unpublishes it. Agents can only declare a folder deployable; you decide what is published. Details are in [`packages/plugin-deploy`](packages/plugin-deploy/README.md).

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/en/deploy-dark.png">
     <img src="docs/assets/en/deploy-light.png" width="900" alt="The Deploy page: published websites, each with its address and a switch.">
   </picture>

## Continue work from Pneuma Skills

Open a library in the Mac app or with `pneuma-base view`. On first use, choose which Pneuma Skills projects or sessions to collect, or skip setup. You can return to **Settings → Pneuma Skills** at any time. Each library on this Mac starts with collection off.

- Choose a project to collect its existing work and follow new sessions in that project.
- Choose an individual session to collect its work and later edits. Other sessions in its project stay outside the library unless you select them too.
- To collect future sessions across projects and quick sessions, turn on the separate new-session switch. It applies from the moment you turn it on. You can still choose older sessions individually.

Collected work appears in **Files → Pneuma Skills** while the library is open. Each project gets a folder, and quick sessions share **Quick Sessions**. The plugin reads the Skills registry and the files named by selected sessions or their checkpoints. It skips internal sessions such as Evolve and sessions without work. Removing a source keeps the copies already in your library.

Select a work to browse it in the detail panel. Turn or jump to any slide, switch between Webcraft sites in the project and pages within a site using tabs, or select a motion or media export in the thumbnail gallery. Expand **Work details** below the preview for its mode, project, and available handoff context. Double-click the work to browse the library's saved copy and original files. On the original Mac, the toolbar icons open the session in a compatible Pneuma Skills desktop app or its recorded thread in Codex. Hover or focus an icon to see its destination.

## Use the command line

Everything in the app has a command. To use the app's own command line, turn on **Install command line tool** in its settings.

```sh
pneuma-base init ~/base                                    # make a folder a library
pneuma-base agent connect claude-code --library ~/base     # connect Claude Code
pneuma-base put ~/Downloads/report.pdf --to inbox/report.pdf --imported --library ~/base
pneuma-base show home --library ~/base                     # Home, as text
pneuma-base view ~/base                                    # the management UI in a browser
pneuma-base --help --library ~/base                        # every command this library has
```

An agent runs commands with its own grant, such as `pneuma-base @claude-code start "<task>"`, or uses the MCP tools of the same names. Commands that decide for the owner, such as enabling a plugin or publishing, are refused for agents; they use `ask` to request your approval. The command line uses the app's language; `PNEUMA_BASE_LANG=en|ja|zh` overrides it.

## Build from source

You need an Apple silicon Mac, Node 22.18 or later, pnpm, and Rust 1.95 or later.

```sh
pnpm install
pnpm build                                   # the storage programs, the packages, and the management UI
app/build.sh --node <node from nodejs.org>   # the Mac app in app/dist/; add --dist for a zip
pnpm pack:dist                               # the command line's package files in dist-packages/
npm install --global ./dist-packages/pneuma-base-<version>.tgz
pneuma-base launcher install                 # point connected agents at this command line
```

After a change, run `pnpm typecheck`, `pnpm lint`, and `pnpm test:changed` ([`TESTING.md`](TESTING.md)). Product text is written in Chinese in the code and translated in each package's `locales/` ([`docs/translating.md`](docs/translating.md)).

## Documents

The documents other than this README are in Chinese.

| Document | For |
| --- | --- |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | How it is built and why |
| [`CONTEXT.md`](CONTEXT.md) | What the owner has decided |
| [`PLUGINS.md`](PLUGINS.md) | Plugin authors |
| [`STORAGE.md`](STORAGE.md), [`PROVIDERS.md`](PROVIDERS.md) | Storage provider authors |
| [`core/README.md`](core/README.md) | The local folder provider |
| [`app/README.md`](app/README.md) | The Mac app |
| [`packages/plugin-deploy/README.md`](packages/plugin-deploy/README.md) | The deploy plugin |
| [`plugins/README.md`](plugins/README.md) | Example plugins |
| [`docs/translating.md`](docs/translating.md) | The product's text and its translations |
| [`TESTING.md`](TESTING.md) | The test suites |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed between builds |
| [`docs/history/`](docs/history/README.md) | Material written before the implementation |

## License

[MIT](LICENSE). The app and the command line's package file in a release carry `THIRD-PARTY-NOTICES.md`, the work of others they include and its licenses. The agent product icons come from [lobe-icons](https://github.com/lobehub/lobe-icons) (MIT); see [`packages/viewer/web/src/agents/NOTICE.md`](packages/viewer/web/src/agents/NOTICE.md). Product names and icons are trademarks of their owners.
