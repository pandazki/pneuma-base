# 测试

测试少而准：每个测试说一件用户、agent、插件作者或存储提供者的作者看得见的事。

## 加一个测试之前

两条规则：

1. **一个行为只说一次，在说得最便宜的那一层。** 内核、开发包和插件在进程内调，最便宜；命令行、HTTP、MCP、浏览器只说自己才有的：命令行是参数、用法错误、退出码、每种结果怎样印；HTTP 是 token、路由和当面确认；MCP 是协议和它与命令行对得上；浏览器是只有浏览器看得见的。下面已经说过的，上面不再说。
2. **断言结果，不断言句子。** 断言退出码、`reason`、`outcome`、`--json` 里的字段、读回来的状态。措辞和风格靠全局一致和写在最上层的规则（`CONTEXT.md` 第 8 节），不靠测试。

另外：同一个行为的几种输入是一个测试里的一张表，真的不同的情况（另一种格式、另一种状态）才各占一个测试；不测内部的助手、中间的形状、类型和常量，写给用户的上限是行为；夹具一个文件建一次；新测试先看它红。单元测试一个超过 30 秒就失败：它该减，或者属于慢的一套。

## 各套测试，什么时候跑

新做的东西先在它真正的地方看一次（页面、应用里），这是第一次的检查；回归只在改到相关的代码时跑，用盖得住它的最小的一套。引进来的库（Markdown 的扩展、渲染器）照它自己的样子工作，不为它写一片测试。

| 套 | 命令 | 在哪 | 什么时候跑 |
| --- | --- | --- | --- |
| 单元 | `pnpm test:changed`（改动的）、`pnpm test`（全部） | `packages/*/test/*.test.ts`（vitest） | 改动时和 CI 的 Check 跑改动的（`scripts/affected-tests.mjs` 选：改了的包的测试；改动在命令行之下时加几个穿过各层的测试；改了界面的服务时加经过它的几个；改了工作区的依赖或测试配置时全跑；`node scripts/affected-tests.mjs` 不加 `--run` 只印出选了什么）。发版跑全部 |
| 浏览器 | `pnpm test:e2e` | `packages/viewer/e2e/*.spec.ts`（Playwright，本机的 Chrome） | 升版本时本机跑全部；平时改了人看见的东西由 CI 跑（Check 旁边的另一个任务），本机只看改了的那一处。等时间的地方用页面的假时钟 |
| 慢 | `pnpm test:slow` | `packages/*/test/*.slow.test.ts` | 发版。要建包、从 registry 装依赖、建整个项目的（包文件、脚手架、`PLUGINS.md` 的例子、外面写的插件、真的安装存储提供者），和每个自带插件的符合性检查 |
| 存储的契约 | `cargo test`（`core/`） | `core/contract` | `core/` 改了时（Core 工作流）。`STORAGE.md` 一句一个检查；`storage install` 对每个要装的提供者跑 |
| 应用 | `app/verify.sh` | `app/` | 升版本时。建好的应用沿新所有者走的路，不要人，等于把应用从头点一遍；平时改了应用，用测试钩子和窗口的截图看改了的那一处 |

发版（打 `v*` 标签）或手动时，Full 工作流在三个 Node 版本上跑全部，并在 Apple 芯片的 macOS 上打包：应用的 zip、命令行和 sdk 的包文件、它们的 sha256。命令行的包和应用里各有一份 `THIRD-PARTY-NOTICES.md`，由打包这一步（`scripts/pack-dist.mjs`、`app/build.sh`）调 `scripts/notices.mjs` 从真正打进去的东西生成：管理界面打包进的 npm 包、存储程序链接的 crate、应用带的 Node；有一个找不到许可，或许可不在它认的表里，打包就失败，由人决定。上传之前，`scripts/check-release.mjs` 在临时的家目录里像下载的人那样用这三个文件：命令行的包不连 registry 安装到一个新的前缀，跑 `init`、`put`、`show home`、`--help`；解开应用的 zip，核对它带着 Node、arm64 的两个存储程序、建好的命令行、Pneuma Skills 插件给桌面面板的 bundle 和 `THIRD-PARTY-NOTICES.md`；核对里面的版本号都一样。本机打好的三个文件也可以这样核对。应用带的 Node 是 `full.yml` 的 `APP_NODE`，Node 发安全版本时跟着升。手动跑时包留在工作流的产物里；标签的各个任务都通过后，这些包挂上以标签为名的 GitHub Release，说明是 `CHANGELOG.md` 里这个版本的那一节。

发一个版本：升版本号改这些文件：`packages/` 下 11 个 `package.json` 的 `version`，`packages/sdk/src/index.ts` 的 `PNEUMA_BASE_VERSION`，`PLUGINS.md` 开头和第 1 节里的版本号，`scripts/test-example-plugins.sh` 和 `plugins/links/package.json`、`plugins/pulse/package.json` 里的包文件名。把 `CHANGELOG.md` 里这个版本的「（未发布）」换成日期，提交到 main，再推一个和各包版本相同的标签（`git tag v<版本> && git push origin v<版本>`）。标签和版本对不上、那一节还写着「未发布」时，打包这一步直接失败。`scripts/bench-*.mjs` 量性能，只报告，不拦（`ARCHITECTURE.md` 第 13 节）。

## 命令行在测试里怎么跑

测试里的 `pneuma-base` 调用不起进程：建好的命令行（`dist/`，所以先 `pnpm build`）装在测试进程的一个单独的线程上（`@pneuma-base/sdk/testkit` 的 `commandLine`），调用一个接一个，各带自己的参数、环境、工作目录和标准输入。真的进程只留给进程本身是要测的东西：界面的服务（`view`）、MCP 的标准输入输出服务、终端里的 Ctrl+D、几个进程同时写、被中途杀掉的写、按路径跑的启动器。

每次跑测试用一个临时的根（`vitest.global-setup.ts`）：`HOME` 和 `PNEUMA_BASE_HOME` 都指到它下面，读不到这台机器真的家目录。要用这台机器上的什么，写进测试自己的临时家目录，用替身，不连真的服务。

测试读的是源文：`vitest.global-setup.ts`、浏览器测试的配置和 `app/verify.sh` 都让产品说中文（`PNEUMA_BASE_LANG=zh`），不管这台机器说什么；测试自己起的进程也带上它。说哪种语言、怎么定，由 `language.test.ts` 一个测试说；每个键都译了、占位符对得上，是 `pnpm lint` 里的 `node scripts/i18n.mjs check` 的事，不是测试的。

## 不减的

- 内核的全化表（`put-table`、`archive-table`、`bundle`、`positions`）和插件的规则表（同步的 `rules.test.ts`、部署的 `kit-model.test.ts`）。
- 门：破坏性的和只给所有者的命令在 agent 的会话里、经授权、没有当面确认时被拒（`packages/kernel/test/owner.test.ts`；命令行上每类一个，`plugin-mechanism.test.ts`；终端的 Ctrl+D；HTTP 的确认；浏览器的对话框）。
- 每个面一个完整的故事：命令行的 `whole-story.test.ts`、端点的 `endpoint-story.test.ts`、MCP 的一次完整任务、浏览器的 `whole-story.spec.ts`。
- 稀疏的规则：没有声明过的扫描一次都不做，回答有界（`sparse.test.ts`）；密钥不离开它的存处。
- 只有存储的门碰资料库（`storage-door.test.ts`）和包之间的导入方向（`dependency-direction.test.ts`）。
- 页、按钮和命令两头对得上（`pages.test.ts`、`buttons.test.ts`）；命令行和 MCP 对得上（`mcp-cases.ts` 的每一例）；两种知道变化的路说的一样（`listener.test.ts`）。
- 保护数据的拒绝（门、写的预期、破坏性命令）每种至少一个测试；`ARCHITECTURE.md` 第 12 节每条不变式列着的测试；存储契约一句一个检查的结构。
