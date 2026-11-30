# links 开发与试装记录

## 契约第 2 版（2026-11-27）

插件现在按插件契约第 2 版写（`contract: CONTRACT`），不走库，也不直接读库里的文件。下面各节记的是按第 1 版写的那一版；其中按本机文件系统判断存在性、跟着符号链接走的说法，现在不成立。

- 查哪些文档：只查它听到的。`onPut`（放入、登记、登记一个目录这一层的散文件、挪）、`onArchive` 和 `onPurged` 把 Markdown 和 HTML 文档记进它自己的记录处（开发包的 `recordStore`，记录库 `documents`）。带标记的目录，记下存储的清单（`storage.content(路径, { manifest })`）里的文档。
- 插件装上之前放进来的文档不查，再放一次（比如 `put <库内路径>` 登记一次）才查。
- 每份文档用 `storage.read(路径, { length })` 读，最多读前 1 MiB；更长的文档只查前 1 MiB 里的链接。
- 目标在不在问 `tools.what`：那里什么都没有才算坏链接。符号链接本身算在；符号链接下面的地方和噪音（比如 `node_modules`）里的地方，存储不看，算不在，会报成坏链接。

使用本目录提供的两个 0.9.0 包，插件契约为 1。保留的试验库在 `.local/library/`，安装副本在 `.local/pneuma-home/plugins/links/`。这个库有两份文档、三处坏链接，可以直接复查。

## 哪些地方需要补证据

| 规范位置 | 我遇到的问题 | 如何确定，以及对插件的影响 |
| --- | --- | --- |
| §4.2，`tools.files()` | 段首说路径都是库内路径；表格没给返回元素的结构，也没说成员路径的起点。把它当成库根相对路径会漏扫整包。 | SDK 的 `BundleFile` 注释写的是相对于带标记的目录。探针中 `things()` 给 `site`，`files('site')` 的一项给 `nested/readme.md`。拼成 `site/nested/readme.md` 才能打开正确的文件。建议在表格里直接给这个例子。 |
| §4.2，`resolve()`、`thing()` | “不在库里”容易同时被理解成路径越界和文件不存在。符号链接的边界也没写。 | `resolve('absent.md')` 对缺失文件仍给对象；探针里的库外符号链接也能被 `resolve` 和 `thing` 接受，而 `things` 和 `files` 略过符号链接。插件用内核枚举来源，自行检查目标的文件系统状态。 |
| §3.6、§7，带标记目录里文件的面板 | 规范示例只打开普通条目。目录整体才算“一样东西”，内部文件能否直接跳到自己的面板，示例没回答。 | 用 `put` 放入含 `index.htm` 的目录，再取 `viewer.item('web/index.htm', { plugin: 'links' })`，实测能拿到这一个文件的节。全库表格的行使用 `{ view: 'item', params: { path: source }, target: 'panel' }`。 |
| §3.2，`onCheck({ since, includeArchived })` | 规范给了参数，没规定针对“当前仍坏”的链接怎样判定时间。来源昨天写成，目标今天被移走，只按来源的修改时间筛就会漏报。 | 采用当前状态语义。每次重新计算，遵守 `includeArchived` 对来源文件的限制。`since` 不截断仍然存在的问题。 |
| §7，测试临时目录 | 规范列了沙箱的库和 home，没有指定沙箱父目录的选项。仅改手工试装的 `PNEUMA_BASE_HOME`，无法说明 SDK 沙箱也在项目里。 | 在启动测试 Node 进程前把 `TMPDIR` 指到 `.local/tmp`，实测 `sb.library` 和 `sb.home` 都落在其下的 `pneuma-base-sandbox-…`。测试结束由 SDK 清理。 |

§4.2 的路径总述至少需要为 `files()` 补一个例外。四个入口的钩子名称、表格行跳转字段和 §8 的安装顺序均按 0.9.0 的规范跑通。

## 我做的取舍

- **哪些文件算来源。** 用内核列出的内容文件，以及带标记目录里计入指纹的成员。扩展名大小写均可，支持 `.md`、`.markdown`、`.mdown`、`.mkd`、`.mkdn`、`.mdwn`、`.html`、`.htm`。按 UTF-8 读取。内核自己的说明和元数据不作来源。目标可以是任意扩展名、没有扩展名，或尚未用 `put` 登记的普通文件。指向内核区的显式相对链接也按存在性检查。
- **归档与权限标志。** 管理页和 `links list` 的“全部”包含归档来源。agent 的 `check` 默认只看活动来源，加 `--include-archived` 才连归档一起看。链接按来源当前所在目录解析。主人命令按 §3.4 声明为 `readOnly: true`、`ownerOnly: false`，已授权 agent 同样可以运行它。插件不修改库内容，也不维护索引。
- **什么算 Markdown 链接。** 按 CommonMark 解析行内链接、图片、引用式链接和嵌入的 HTML。重复使用同一定义会报出每个使用位置。未使用的定义、代码例子、注释和普通文本中的路径不报。没有添加 wiki 链接语法。
- **什么算 HTML 链接。** 按元素和属性提取静态 URL，包括导航、图片、脚本和样式表引用、媒体、表单、`srcset` 候选、SVG 的 `href` 和声明式 `meta refresh` 的显式目标。解析 `noscript` 和模板里的字面引用。第一条有效参与文档的 `base[href]` 决定相对地址的起点；外站、站点绝对或越出库根的基址使相对地址无法归入本库。若基址指定另一份文件，纯片段、纯查询和空地址也可能指向该文件。不执行 JavaScript，也不展开 CSS 或模板语言。
- **如何判断缺失。** 去掉查询串和片段，每段百分号编码解码一次。绝对 URL、站点根路径、协议相对地址、越过库根的路径和明确的目录引用跳过。无扩展名的地址照查，不猜测 `index.html`。已存在的目录不算缺失文件。按本机文件系统判断存在性；畸形 UTF-8 转义、编码的路径分隔符或 NUL 跳过。
- **符号链接与变化中的文件。** 普通来源不沿符号链接读取。目标是库内别名时检查其指向；指向库内缺失文件的悬空别名会报，出库、循环或超过 40 跳的链跳过。绝对符号链接只接受以库真实根路径起头的地址。扫描只在本次调用中复用文件元数据。检查途中移走的来源会跳过，整次扫描没有跨文件的一致快照。
- **怎样定位。** 每次实际出现的引用单独占一行。行、列从 1 起算。Markdown 定位到链接或图片标记，HTML 定位到属性名。同一个 `srcset` 的候选共用属性位置。`href` 是语法解析后的值，所以 HTML 的 `&amp;` 会显示为 `&`；`target` 单列为去除查询串和片段、解码后的库内路径。

## 卡住、走错和绕过的地方

1. 我先按压缩包文件名把 SDK 写成了依赖名 `pneuma-base-sdk`。npm 会按这个名字安装，规范示例导入的却是 `@pneuma-base/sdk`。看过 `plugin new` 生成的清单后修正为后者，两份依赖都引用当前目录的 tgz。这个失误出在我的引导安装。规范 §1 示范全局安装，这次用项目内的 CLI 来隔离家目录。
2. npm 11.20.0 提示 esbuild 的 postinstall 尚未加入 allowScripts。平台二进制可用，后续构建成功，无需修改全局 npm 设置。规范附录 N8 已提到这一情形。
3. 解析交错 HTML 标签时，parse5 可能把一个源码标签恢复成多个 DOM 元素，最初会重复统计。现在按源码属性偏移去重，两个真正独立的引用仍报两次。默认解析模式还会略过 `noscript` 的后备资源，这两种情况都有回归用例。
4. 为核对真实点击，我尝试用隔离配置启动本机 Chrome 及项目内下载的 Chrome Headless Shell。两者都在打开页面前退出，后者明确报告 macOS 拒绝注册 Mach 服务。随后用 jsdom 加载临时库管理服务实际提供的页面和 ES 模块，点击导航和表格行。jsdom 需要补上浏览器的字体状态接口，且没有 Canvas 排版能力。这次验证覆盖点击处理、地址变化和面板内容；没有做像素、布局或真浏览器人工验收。这是验证环境的限制。

## 为弄明白这些事，我实际看过什么

正式依据是 `node_modules/pneuma-base/PLUGINS.md`。下面列出此外用到的材料，路径均相对项目，通用编程工具的规则另列。

| 材料 | 用途 |
| --- | --- |
| `.local/scaffold/package.json`、`tsconfig.json`、`scripts/build.mjs` | 本地 CLI 执行 `plugin new .local/scaffold --name links --packages .` 生成的样板。看了真实包名、版本、类型检查和打包方式。项目改用相对 tgz 路径，产物只有入口和认知段。 |
| `node_modules/@pneuma-base/sdk/dist/types.d.ts` | 查 `BundleFile`、路径工具、`CheckRequest`、`PluginSection`、面板钩子、行、单元格和块的公开声明。引导安装阶段也以未加作用域的安装路径查过同一份声明。递归搜索还命中过 `dist/kit/deploy/reconcile.d.ts`、`target.d.ts` 的类型引用行。列过包内文件名以定位声明。 |
| 当前项目的 `package.json`、`package-lock.json`、`tsconfig.json`、`.local/env.sh`、`src/` 和 `test/` | 核对本地安装路径、实际依赖、测试隔离、四个入口与解析器的字段约定。这些是本次写的文件。 |
| `.local/scan-probe/index.js`、自建试验文件、CLI 帮助与标准输出 | 用自己的探针查询缺失路径、包成员、符号链接。看了 `plugin new --help`、CLI 通用帮助、`plugin list`、`put`、`archive`、`check` 和 `links list` 的真实答复。 |
| SDK testkit 的黑盒结果，管理服务生成的页面和 DOM | 调用 `sandbox`、`conformance`、`viewer.state/view/item`。点击探针只加载和执行服务发来的前端模块，断言页面文本、表格行和地址片段。解析器也用短输入观察过实际输出。没有以 CLI、SDK 或管理界面的实现源码作参考。 |
| 通用的 TypeScript 开发指引 | 读了工具提供的 `typescript-best-practices/SKILL.md`、`poteto-mode/references/codex-tools.md` 和 `principle-type-system-discipline`、`principle-boundary-discipline` 两份规则，用于类型和工具使用。它们没提供 Pneuma 接口信息。 |

没有查找或阅读 Pneuma Base 源码仓库，也没有查看这台机器上别处的同名目录。

## 验收与复查

在 Node 26.13.0、npm 11.20.0 上，最终一次 `npm test` 通过 12 项，失败 0 项。其中一项调用官方 `conformance(dist, …)`，另有真实 CLI、查看器服务、文件系统边界和解析器测试。集成测试向库里补上目标文件后，再次打开管理页和面板、运行两条命令，坏链都已消失。测试输出保存在 `.local/test-result.txt`。

手工验收另建了 `init --bare` 的库，执行 `plugin install dist`、`plugin enable links`，用 `put` 放入两个互相引用的文件。最终构建后再次安装，并用 `cmp` 核对 `index.js` 和认知段都与安装副本相同。`plugin list --library .local/library` 显示 `links 0.1.0  契约 1 · 装上来的 · 这个库装了`。agent 的 `check` 和主人的 `links list` 输出一致。

| 来源与位置 | 文档中的链接值 | 缺少的文件 |
| --- | --- | --- |
| `notes/guide.md:4:1` | `../plans/roadmap.md#时间` | `plans/roadmap.md` |
| `notes/guide.md:5:1` | `../assets/flow%20chart.svg` | `assets/flow chart.svg` |
| `pages/start.html:3:4` | `faq.html?lang=zh#问题` | `pages/faq.html` |

管理页一共三行。点击第三行后地址片段变为 `#view=links.broken&panel=item&panel.path=pages%2Fstart.html`，右侧表里仅一行，位置为 `3:4`。两份命令答复在 `.local/demo-check.json`、`.local/demo-list.json`，DOM 点击断言的结果在 `.local/dom-click.json`。临时管理服务已关闭，试验库和安装目录保留。

从当前目录复查这次试装，可执行以下命令。环境文件把 HOME、PNEUMA_BASE_HOME、npm 缓存和临时目录都指到项目的 `.local/`。

```sh
. .local/env.sh
npm test
./node_modules/.bin/pneuma-base --library .local/library --as demo check
./node_modules/.bin/pneuma-base --library .local/library links list
./node_modules/.bin/pneuma-base view .local/library --no-open
```

最后一条打印本次管理服务的本机地址。打开后点击「坏链接」，再点任意一行即可看对应源文件。

## 三种语言（2026-11-30）

按 0.10.0 规范第 6 节「三种语言」，插件现在说中文、日文和英文。代码仍用中文写，中文是键。依据只有 `node_modules/pneuma-base/PLUGINS.md`、开发包的声明文件，和命令行在三种语言下的真实答复。

- `src/tr.ts`：`translator(LOCALE, { en, ja })`。
- `src/index.ts`、`src/scan.js`：给人和 Agent 读的字都改成 ``tr`…` ``，共 11 句：视图和节的标题、空表的「暂无失效链接」、四个列名、所有者命令和插件的 `summary`、认知段的 `title`、视图的副标题、记录的解析理由。副标题是一整句，英文写 `{0} {0|link|links} in the whole library, archived files included`。认知段改用 `localizedText(new URL('./', import.meta.url), 'cognition.md')` 读。
- `src/locales/en.ts`、`src/locales/ja.ts`：`npm run i18n` 生成，11 个键都已填。
- `src/en/cognition.md`、`src/ja/cognition.md`：认知段的两份译文。
- `scripts/i18n.mjs`（规范给的那几行）和 `package.json` 的 `"i18n"`。
- `scripts/build.mjs`：把两份译文复制到 `dist/en/`、`dist/ja/`。
- `check` 和 `links list` 的每一行是 `来源:行:列  链接 → 目标`，只有数据，不译。

### 规范没写或没写清的地方

| 规范位置 | 我遇到的问题 | 如何确定，以及对插件的影响 |
| --- | --- | --- |
| §6「三种语言」第一段，进程的语言怎样定 | 只写「启动时定（`ARCHITECTURE.md`「语言」）」。这份文件不在两个包里。 | 开发包 `locale.d.ts` 里 `processLocale` 的注释给了次序：`PNEUMA_BASE_LANG`，本机的语言文件，`LC_ALL`、`LC_MESSAGES`、`LANG`，最后英文。本机 `LANG=en_US.UTF-8`，所以不设 `PNEUMA_BASE_LANG` 时 `npm test` 和命令行都说英文，不是中文。在 `$PNEUMA_BASE_HOME/language` 写 `ja` 后，内核和插件都说日文；打进 `dist/index.js` 的那份开发包认的是同一个文件。 |
| §7，沙箱调用的环境 | 带入的变量列了 `PATH`、`TMPDIR`、`TEMP`、`TMP`、`SYSTEMROOT`、`LANG`、`LC_ALL`，没有 `PNEUMA_BASE_LANG`。照这句读，`PNEUMA_BASE_LANG=ja npm test` 里的沙箱不说日文。 | 探针打印 `sb.env`：设了 `PNEUMA_BASE_LANG=ja` 时其中有它，`check` 的节标题是「リンク切れ（links）」。四种设置下的 `npm test` 各在自己的语言里跑。 |
| §3.1、§7，`cognition` 检查和译文 | 「认知段用哪种语言写由插件定，检查三种都认」。我先读成三份认知段都查。 | `cognition` 只查这次进程语言的那一份。把 `src/ja/` 和 `dist/ja/` 认知段第一句里的标题改掉，不设 `PNEUMA_BASE_LANG` 跑符合性检查，12 项全过；`PNEUMA_BASE_LANG=ja` 时 `cognition` 不通过，报「标题后的第一句不是「このライブラリでは**リンクチェック**プラグインが有効です。」」。`languages` 只比 `{{…}}` 标记，不看标题和第一句。三份认知段要 `npm test` 在 en、ja、zh 下各跑一遍才都查到，规范没说要这样跑。 |
| §3.1，译文的标题行 | 规则写「中间是全角冒号」，没说英文的标题怎么写。 | 内核自己的英文说明写 `## Provenance: each item's origin, basis, and actors`，半角冒号加空格。我照它写 `## Link check: find broken links with check`，英文下 `cognition` 通过；去掉冒号时报「不是「## <功能>：<用法>」形式的标题」。日文照内核用全角冒号。 |
| §3.1，第一句里的 `<title>` | 没说是插件的 `title` 还是认知段的 `title`，也没说译文里取哪个值。本插件没有 `title` 字段。 | 日文下检查期待「リンクチェック」，即认知段 `title`（``tr`链接检查` ``）的日文。目录里这一键的译文必须和 `src/<语言>/cognition.md` 第一句的粗体字相同；没有东西把两处连起来，只有在那种语言下跑的 `cognition` 发现得了。 |
| §8，`dist/` 的样子 | 目录树只有 `index.js`、`cognition.md`、`ui/`。§6 只说译文「构建时一起放进 `dist/`」；不是 `plugin new` 生成的项目要加什么，只给了 `scripts/i18n.mjs`，没给构建的改法。 | `localizedText` 的注释说译文在 `<dir><locale>/<name>`。`scripts/build.mjs` 把 `src/<语言>/cognition.md` 复制到 `dist/<语言>/cognition.md`。 |
| §6「译哪些」，记录的解析理由 | `recordStore` 的 `parse` 答一句为什么一条事实不是本插件的记录，它进 `skipped[].reason`。「译」和「不译」两份清单都没提它。插件读记录时丢弃 `skipped`，人和 Agent 都看不到这句。 | 改成 `tr`，多两条译文。照拒绝理由写成英文短词也说得通。 |
| §6 用词表 | 没有「补录」。 | 取命令行 `plugin --help` 的说法：英文 backfill，日文「補完」。「失效链接」译作 Broken links、「リンク切れ」，「来源文件」译作 Source file、「リンク元ファイル」，这些是我定的。 |

### 卡住的地方

1. 包文件重新构建后版本号仍是 0.10.0。`npm install` 答「up to date」，`node_modules/pneuma-base/PLUGINS.md` 还是旧的一份，比仓库根目录的那份少五十多行：没有「放在哪」「怎么写」「怎么查」，检查表里没有 `languages`。删掉 `node_modules/pneuma-base`、`node_modules/@pneuma-base` 和 `package-lock.json` 再 `npm install`，两份才相同。这是 npm 按版本号判断的结果，不归规范管；但只读旧规范的作者不知道有新的一节。
2. 工具说的语言不一致。`npm run i18n` 不论 `PNEUMA_BASE_LANG`、`LANG` 怎么设，都用中文答「src/locales/en.ts: 11 个键，0 个待翻译」。符合性报告是中文（§1 写明了），其中 `languages` 的问题行却是英文：「src/locales/en.ts  untranslated: "缺失的目标"」「src/ja/cognition.md  its {{…}} markers differ from src/cognition.md」。

### 验收与复查

在 Node 25.1.0、npm 11.6.2 上，`npm test` 在 `PNEUMA_BASE_LANG` 未设置、`en`、`ja`、`zh` 下各跑一次，每次 13 项通过、0 项失败；符合性检查 12 项都通过，含 `languages`。为确认检查查得出问题，我分别做了四处改坏：英文目录清空一条译文，`languages` 报 untranslated；日文认知段的 `{{授权的名字}}` 换掉，`languages` 报标记不同；英文标题去掉冒号，英文下 `cognition` 不通过；日文第一句换标题，日文下 `cognition` 不通过。都已改回并重新构建。

手工试装在项目外的临时目录：`plugin install dist`，每种语言 `init` 一个库，启用前放一份含坏链接的文档，`plugin enable links`，再放两份，以 Agent 运行 `check`、`show links.broken`、`show item --path pages/start.html`，以所有者运行 `links list`，另在一个空库上运行 `links list`。三处坏链接两种语言都报出，启用前那一份经补录也报出。

| 在哪 | English | 日本語 |
| --- | --- | --- |
| `plugin enable` | `Enabled plugin "Link check"; the library description was regenerated.` | `プラグイン「リンクチェック」を有効にしました。ライブラリの説明を再生成しました。` |
| `plugin list` | `Checks relative links within the library in Markdown and HTML files` | `Markdown と HTML ファイル内の、ライブラリ内を指す相対リンクを確認します` |
| 说明里的认知段 | `## Link check: find broken links with check`，`This library has the **Link check** plugin enabled.` | `## リンクチェック：check でリンク切れを見つける`，`このライブラリでは**リンクチェック**プラグインが有効です。` |
| `check` 的节 | `## Broken links (links)` | `## リンク切れ（links）` |
| `links list` 的帮助 | `Lists the broken links in the whole library, archived files included (links)` | `ライブラリ全体のリンク切れを一覧表示します（アーカイブ済みのファイルを含む）（links）` |
| `show links.broken` | `# Broken links`，`3 links in the whole library, archived files included`，列 `Source file  Line:column  Link  Missing target` | `# リンク切れ`，`ライブラリ全体で 3 件（アーカイブ済みのファイルを含む）`，列 `リンク元ファイル  行:列  リンク  存在しないリンク先` |
| 条目面板 | `## Broken links`，列 `Line:column  Link  Missing target` | `## リンク切れ`，列 `行:列  リンク  存在しないリンク先` |
| 空库的 `links list` | `No broken links` | `リンク切れはありません` |

`check` 和 `links list` 的数据行在两种语言里相同，例如 `pages/start.html:1:4  faq.html?lang=en#q → pages/faq.html`。
