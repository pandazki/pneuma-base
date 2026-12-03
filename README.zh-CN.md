# Pneuma Base

[English](README.md) · 简体中文

Pneuma Base 是你和自己的 Agent 共用的资料库。它是一个普通的文件夹：导入的资料和 Agent 生成的东西都放在里面，每个条目记着它来自哪次会话、依据了什么。你在 Mac 应用里管理它，Agent 用命令行或 MCP 读写它。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
  <img src="docs/assets/home-light.png" width="900" alt="首页：三件待处理和 Agent 的最近动态。">
</picture>

## 拿到应用

应用在装有 macOS 14 或更高版本的 Apple 芯片 Mac 上运行，自带 Node 和命令行。从 [Releases 页面](https://github.com/pandazki/pneuma-base/releases)下载 `Pneuma-Base-<版本>-arm64.zip`，双击解压，把「Pneuma Base」移动到「应用程序」文件夹。

应用没有用开发者证书签名，也没有经过 Apple 公证，第一次打开时 macOS 会拦下：

- **macOS 15 及更高版本：** 双击应用，在提示里点「完成」。选取苹果菜单 >「系统设置」，点按边栏中的「隐私与安全性」，向下滚动到「安全性」，点「仍要打开」。这个按钮在尝试打开应用之后约一小时内可用。输入登录密码，点「好」。再打开一次应用并确认。
- **macOS 14：** 在「访达」里按住 Control 键点按应用，从快捷菜单中选取「打开」，再点「打开」。

之后双击就能打开。不用应用、只用命令行时，从同一个发布版本的包文件安装：`npm install --global ./pneuma-base-<版本>.tgz`（要 Node 22.18 以上）。也可以从这个仓库构建应用（见「从源码构建」）。

## 头五分钟

1. **选一个文件夹。** 打开应用，选一个文件夹，它就成为资料库。应用常驻菜单栏，面板里是待处理的事。应用说简体中文、日本語、English，在「设置 › 语言」里选。

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tray-dark.png">
     <img src="docs/assets/tray-light.png" width="340" alt="菜单栏的面板：待处理和最近动态。">
   </picture>

2. **连接 Agent。** 首页的「快速开始」列出这台机器上的 Agent（Claude Code、Codex、Cursor、Claude Desktop），点「连接」。别的 Agent 可以自己连接：把首页上那句话发给它，再在「待处理」里点「允许」。Codex 在沙箱里运行，要用 `codex --add-dir <资料库目录>` 启动。

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agents-dark.png">
     <img src="docs/assets/agents-light.png" width="900" alt="Agent 页：四个已连接的 Agent，一个带配对码请求连接。">
   </picture>

3. **添加资料。** 把文件拖到窗口上，或者在访达里直接拷进资料库的文件夹，都记为你导入的。

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/files-dark.png">
     <img src="docs/assets/files-light.png" width="900" alt="文件页的图标视图。">
   </picture>

4. **看 Agent 做了什么。** 对已连接的 Agent 说「查看我的 Pneuma Base 资料库中有哪些内容。」它生成的东西放进资料库，写明依据。首页的「最近动态」列出来，条目的「溯源」一节写着它从哪来。

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/library-dark.png">
     <img src="docs/assets/library-light.png" width="900" alt="资料库页，打开了一个条目的溯源。">
   </picture>

5. **发布一个网站。** 在「设置」里启用「部署」，连接一个 PneumaSpace 或本地文件夹，点「发布条目」。每一行的开关关掉就取消发布。Agent 只能声明目录可部署，发不发布由你定。细节见 [`packages/plugin-deploy`](packages/plugin-deploy/README.md)。

   <picture>
     <source media="(prefers-color-scheme: dark)" srcset="docs/assets/deploy-dark.png">
     <img src="docs/assets/deploy-light.png" width="900" alt="部署页：已发布的网站，各有地址和开关。">
   </picture>

## 从 Pneuma Skills 继续工作

在 Mac 应用里或用 `pneuma-base view` 打开资料库。首次使用时可以选择要收录的 Pneuma Skills 项目或会话，也可以跳过。以后随时可以到**设置 → Pneuma Skills** 修改。这些选择按本机的资料库分别保存，默认关闭收录。

- 选择整个项目，会收录项目已有的作品，并自动跟进这个项目的新会话。
- 只选择一个会话，会收录它的作品和后续修改。同项目的其他会话仍可单独选择。
- 如果也想收录其他项目和快速会话里的新会话，可以单独打开自动收录。它从开启时起生效，较早的会话仍可手动选择。

资料库打开期间，收录的作品会出现在**文件 → Pneuma Skills**。每个项目各有一个目录，快速会话集中在 **Quick Sessions**。插件读取 Skills 会话索引，以及所选会话的记录或检查点指向的文件。演化等内部会话和没有作品的会话会自动跳过。停止关注后，库里已有的作品会保留。

单击作品即可在详情面板翻页、跳到指定幻灯片，或选取缩略图浏览动画素材。Webcraft 可在同一项目的网站之间切换，也可用页签切换站内页面。展开预览下方的 **作品信息** 可查看项目、模式和交接记录。双击作品可浏览资料库保存的副本和原始文件。在原来的 Mac 上，工具栏的图标可回到兼容版本的 Pneuma Skills 桌面应用，或打开作品对应的 Codex 对话。鼠标悬停或键盘聚焦可查看图标说明。

## 命令行

应用里的每件事都有对应的命令。要用应用自带的命令行，在应用的设置里打开「安装命令行工具」。

```sh
pneuma-base init ~/base                                    # 把一个文件夹初始化为资料库
pneuma-base agent connect claude-code --library ~/base     # 连接 Claude Code
pneuma-base put ~/Downloads/报告.pdf --to inbox/报告.pdf --imported --library ~/base
pneuma-base show home --library ~/base                     # 首页，印成文字
pneuma-base view ~/base                                    # 在浏览器里打开管理界面
pneuma-base --help --library ~/base                        # 这个资料库能用的全部命令
```

Agent 带着自己的授权调用，比如 `pneuma-base @claude-code start "<任务>"`，或者用同名的 MCP 工具。替所有者做决定的命令（启用插件、发布这类）对 Agent 拒绝，Agent 用 `ask` 请你批准。命令行说应用里选的语言，`PNEUMA_BASE_LANG=zh|ja|en` 可以另指定。

## 从源码构建

要 Node 22.18 以上、pnpm 和 Rust 1.95 以上，在 Apple 芯片的 Mac 上构建。

```sh
pnpm install
pnpm build                                   # 存储的程序、各个包和管理界面
app/build.sh --node <nodejs.org 的 node>     # Mac 应用，在 app/dist/；加 --dist 另打一个 zip
pnpm pack:dist                               # 命令行的包文件，在 dist-packages/
npm install --global ./dist-packages/pneuma-base-<版本>.tgz
pneuma-base launcher install                 # 让已连接的 Agent 用这份命令行
```

改代码之后跑 `pnpm typecheck`、`pnpm lint` 和 `pnpm test:changed`（见 [`TESTING.md`](TESTING.md)）。产品的文字在代码里用中文写，译文在各个包的 `locales/` 里（见 [`docs/translating.md`](docs/translating.md)）。

## 文档

| 文档 | 写给谁 |
| --- | --- |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | 怎样建起来，为什么这样建 |
| [`CONTEXT.md`](CONTEXT.md) | 所有者定下的事 |
| [`PLUGINS.md`](PLUGINS.md) | 写插件的人 |
| [`STORAGE.md`](STORAGE.md)、[`PROVIDERS.md`](PROVIDERS.md) | 写存储提供者的人 |
| [`core/README.md`](core/README.md) | 本机文件夹提供者 |
| [`app/README.md`](app/README.md) | Mac 应用 |
| [`packages/plugin-deploy/README.md`](packages/plugin-deploy/README.md) | 部署插件 |
| [`plugins/README.md`](plugins/README.md) | 示例插件 |
| [`docs/translating.md`](docs/translating.md) | 产品的文字和翻译 |
| [`TESTING.md`](TESTING.md) | 各套测试 |
| [`CHANGELOG.md`](CHANGELOG.md) | 各个构建之间变了什么 |
| [`docs/history/`](docs/history/README.md) | 实现之前写下的材料 |

## 许可

[MIT](LICENSE)。发布版本里的应用和命令行的包文件带着 `THIRD-PARTY-NOTICES.md`，列出其中别人的作品和它们的许可。管理界面里 Agent 产品的图标来自 [lobe-icons](https://github.com/lobehub/lobe-icons)（MIT），见 [`packages/viewer/web/src/agents/NOTICE.md`](packages/viewer/web/src/agents/NOTICE.md)。各产品的名称和图标是其所有者的商标。
