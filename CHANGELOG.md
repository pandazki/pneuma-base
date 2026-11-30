# 变了什么

写给用过早先构建的人：升级之后会遇到哪些不同，打开旧资料库时会发生什么。新的版本在前。

## 0.10.0（未发布）

### 三种语言

产品说简体中文、日本語、English：页面、命令行的答复和帮助、给 Agent 读的资料库说明和技能、MCP 工具的描述、Mac 应用的菜单和对话框，都在同一种语言里。

- 在 Mac 应用的设置里选「语言」：跟随系统（缺省）、简体中文、日本語、English；面板的「···」和设置页的「本机」一节里也能选。改了不用重启应用：菜单、窗口和面板立刻换成新的语言。
- 应用把语言写进 `$PNEUMA_BASE_HOME/language`，已连接的 Agent 跑的命令行读它，所以 Agent 收到的答复和你看到的页面说同一种语言。没装应用时，命令行按环境的 locale（`LANG`）说；`PNEUMA_BASE_LANG=zh|ja|en` 指定一次。
- 跟随系统时，取 macOS 首选语言里第一个产品说的；都不是时说 English。以前的版本只说中文：系统语言不是中文、日文的机器，升级后应用和命令行说 English，在设置里选「简体中文」即回到以前的样子。
- 资料库说明 `PNEUMA-BASE.md` 在应用或 `pneuma-base view` 打开资料库时按当前语言重写。已安装给 Agent 的技能留在安装时的语言，它只指向说明。
- 记录里的字不翻译：任务、备注、决策照原样显示；以前存下的整句答复（比如所有者命令的答复）留在中文。
- 插件也说三种语言，规范在 `PLUGINS.md`「三种语言」：
  - `pneuma-base plugin new` 生成的项目从一开始就说三种：`src/tr.ts`、`src/locales/` 的两个目录、认知段的两份译文。改了文字之后运行 `npm run i18n`，目录跟着代码重写，新的键留空待翻译。
  - 符合性检查多了一项 `languages`：说不止一种语言的插件，每个键都要有译文，占位符要和键一样，认知段要有译文。只说一种语言的插件照样通过，只多一条提醒。
  - 代码可以用三种语言里的任一种写，缺省是中文：`translator(LOCALE, catalogs, source)`、`localizedText(dir, name, source)`。
  - 插件自己画的页从 `onData` 收到 `lang`，页的 `<html lang>` 也设成它。页上没有自己的字：字由插件经 `tr` 写好，放进块的 `data`。`languages` 查 `src/ui/` 下的页，注释以外有源语言的字就指出那一行。
  - 部署插件的看板（`ui/board.html`）也说三种语言：按钮、卡片上的版本和请求数、访问时间、开关已关闭的一节。
  - 两个示例插件 `links` 和 `pulse` 也说三种语言了。
- 符合性检查认三种语言的认知段第一句：中文「此资料库已启用**<标题>**插件。」，日文「このライブラリでは**<标题>**プラグインが有効です。」，英文「This library has the **<标题>** plugin enabled.」。认知段用哪种语言写由插件定，在说哪种语言的机器上跑插件自己的 `npm test` 都一样。

### 链接

新插件「链接」（`link`）：收藏一个网页，或接入本机一个已经整理好的文件夹，内容留在原处，不镜像也不拷入。由所有者 `plugin enable link` 启用。

- 链接是一个以 `.link` 结尾的条目，里面的 `link.json` 记着目标、标题和上次看到的状态。Agent 读过目标后写摘要（`summary.md`），挑几张关键的快照（`snapshots/`）。
- Agent 用 `say link <路径> <网址或本机文件夹>` 添加，`say link <链接>` 再看一眼，`say summary`、`say snapshot` 写摘要和快照。目标变了，`inspect` 说摘要可能已过期。
- 替换已有的摘要或快照时，旧的由溯源保留为历史副本。
- 文件页里链接有自己的图标，双击打开它的页：目标、状态、摘要、快照，文件夹链接还能一层层看目标里的内容（只读）。点一下时详情面板先显示这些。头上的「添加链接」添加网页或本机文件夹。桌面面板的「在主窗口中打开」也打开这一页。
- `say` 的内容写 `-` 时读标准输入。
- 插件可以认领一种以某个后缀结尾的条目目录（`presents`），在文件页里给它图标、打开自己的页，见 `PLUGINS.md`。
- `link check [<文件夹>]` 一次检查文件夹中（缺省整个资料库）所有链接的目标，有进度，可以中途停下，列出有变化和无法访问的。
- 插件可以给链接提供自己的查看方式（`looks`），例如某个网站的 API 或一个代码仓库：添加链接时自动选用，或用 `--look` 指定。
- 打开一个链接（它的页或详情面板）时，在后台检查一次目标还能不能访问，页面不等它。页上写「最近一次访问成功」，最近一次失败时带标记；文件夹不在了写「目标不存在」，首页的「待处理」立刻提醒归档；网页连续 7 天、至少 3 次访问失败才提醒。同一个链接 10 分钟内只检查一次，记录只在这台机器上。
- 插件可以声明探针（`probes`）：检查条目所代表的资料库外的东西，由内核在有人看这个条目时统一调度、记录和提醒，见 `PLUGINS.md`。

### 桌面面板

- 设置里的「在桌面上显示面板」（缺省关）在桌面上放一块面板：最新条目和最近动态。它和系统的桌面小组件在同一层，在所有窗口之下，点壁纸露出桌面时看得见。要 macOS 26 或更高。
- 面板由一片片系统的液态玻璃组成：头、每个条目的缩略图块、动态、添加按钮。有大、中、小三种尺寸，在面板的右键菜单里选；换尺寸时各片玻璃流到新的位置，多出来的分出来，少掉的融回去。
- 按住面板上不是按钮或条目的任何地方都能拖动，位置记住。
- 条目点了在面板里打开，撑满当前尺寸：图片、视频、PDF、Markdown、文本、站点都能看；左上角返回，右上角在主窗口中打开、在默认应用中打开。拖出去是副本。
- 面板的动作短而带一点回弹：换尺寸、打开和返回都在三分之一秒左右。打开时内容先读好，玻璃带着内容长出来；图片在后台解码到面板用得上的大小，Markdown 在后台解析，长文只排版看得见的部分。宽的缩略图裁在自己的块里，不再把块撑宽、压到旁边。
- 拖到面板上的文件和拖到窗口上的一样，记为我导入：拖着时添加按钮长成一个框，显示这些文件；松开后逐个显示添加的进度，做完画一个勾。添加按钮选的文件也一样。
- 面板取的是内核的新页 `desk`，`show desk` 印同一页。插件的视图声明 `desk: true` 就把块放进去（`PLUGINS.md`「桌面面板」）；溯源插件给「最新条目」和「最近动态」。

### 右键菜单和详情面板

- 窗口里文件的右键菜单，点任何一项都会让应用退出，所以看上去「没反应」：菜单项的动作名和系统自带的方法撞了名。现在每一项都照常工作。
- 条目的详情面板把预览放在最前面，开着，画法和主面板里原处显示的一样；溯源、版本、搜索这些排在它下面。预览右上角的按钮在主面板里原处显示。
- 详情面板可以拉宽到窗口的三分之二（旁边的主面板至少留 360 点）。

### 菜单栏面板

- macOS 26 起，菜单栏的面板是一块系统的液态玻璃，和桌面面板一样。
- 资料库的服务一起来，面板的网页就在后台载入好：第一次点图标不再先闪出一大块黑底、过半秒才有内容。
- 桌面面板里打开的 Markdown 和文本垫一层和应用外观一样的底，在玻璃上也看得清。

### 在主窗口里原处看文件

- 资料库页和文件页里双击一个文件，主面板换成这个文件：图片、视频、声音、PDF、Markdown、文字都在页里显示，左上角返回（Esc），右上角显示详情、在访达中显示、在默认应用中打开。以前双击在 Mac 应用里用默认程序打开，现在是 ⌘↓。
- Markdown 画出来：GitHub 的写法，中文、日文里的 `**强调**` 照样加粗，加上公式（`$…$`、`$$…$$`）、脚注、提示框（`> [!NOTE]`）、标题锚点、代码高亮和 Mermaid 图。点资料库里另一个文件的链接，原处换成那个文件。
- 双击登记成一个条目的目录（比如 Agent 生成的一个文件夹），文件页走进它的第一层，可以一层层往下看；资料库页「未登记的目录」里的一个点了也是走进去。
- 桌面面板的「在主窗口中打开」：文件到资料库页它所在的文件夹，选中它并原处显示；目录条目到文件页它的第一层。
- 「在访达中显示」把访达带到前面：以前在 macOS 14 以后访达选中了文件但不出来。

### 选，不打路径

- 表单里凡是资料库里的位置都从资料库的目录树里选：移动、恢复到新路径、从本机添加的位置是一个文件夹加一个名称，可以就地新建文件夹；授权、连接和允许的子文件夹选一个文件夹，根是整个资料库；补充依据、标记为生成的依据条目和忽略规则的路径勾选条目。目录树按需逐层读取，方向键、回车、首字母都能用。
- 这台机器上的目录或文件（技能目录、插件目录、同步目标、部署的本地文件夹、导出版本的去处、从本机添加的文件）在 Mac 应用里用「选择文件夹…」「选择文件…」弹出系统的打开面板；浏览器里仍可输入。
- 导出活动的开始和结束时间是日期选择。
- 插件的动作输入和命令参数可以写 `pick`，表单就照它让人选（`PLUGINS.md`）。

### 其他

- 启用或停用插件的答复说插件的名称（「部署」），不说它的标识。
- 允许配对时，同名的授权已经存在就沿用它，待处理里写「沿用已有授权」，不再写「新建授权」。
- 构建 `core/` 要 Rust 1.95 以上，旧的工具链直接说出这一句。
- Mac 应用日志里拖放的来处写成 `window`、`menu bar`、`chooser`。
- 设置里的「直接拷入的文件记为我添加」改叫「直接拷入的文件记为我导入」，和它登记的来源用同一个词。
- 条目面板里关于文件的一节叫「文件信息」；设置页的密钥按钮写「设置密钥」。

## 0.9.0（未发布）

### 改了名的命令、参数和取值

命令行不认旧名字，没有别名：输入旧的命令答「未知命令」，旧的参数答「不支持 --…」。资料库里用旧名字记下的记录和还没处理的请求照样读，按新名字算。

| 旧 | 新 |
| --- | --- |
| `grant issue` | `grant create` |
| `plugin add`、`plugin remove [--anyway]` | `plugin enable`、`plugin disable [--force]` |
| `plugin catch-up` | `plugin backfill` |
| `noise list`、`noise add`、`noise remove` | `ignore list`、`ignore add`、`ignore remove` |
| `put --brought`、`--made`、`--from-outside` | `put --imported`、`--generated`、`--from-external` |
| `find --origin brought`、`made` | `find --origin imported`、`generated` |
| `say doing`、`say decided`、`say from` | `say task`、`say decision`、`say basis` |
| `say from --from-outside` | `say basis --from-external` |
| `ledger held list`、`restore`、`drop` | `ledger copies list`、`restore`、`drop` |
| `ledger leave` | `ledger dismiss` |
| `ledger register --inside` | `ledger register --recursive` |
| `search embedder set`、`clear` | `search embedding set`、`clear` |
| `deploy on`、`deploy off` | `deploy publish`、`deploy unpublish` |
| `space on`、`off`、`sync`、`list`、`target set` | `deploy publish`、`unpublish`、`sync`、`list`、`target set` |
| `deploy target set --kind dir`、`sync target set --kind dir` | `--kind folder` |
| `space target set --kind machine` | `deploy target set --kind self-hosted` |

- MCP 工具的名字跟着命令改，比如 `ignore_list`、`plugin_backfill`、`ledger_copies_list`、`deploy_sync`。
- `--json` 的答复里，来源的种类是 `imported`、`generated`、`unknown`，动态里的动作是 `imported`、`generated`、`task`。
- 旧的「说」的种类（`doing`、`decided`、`from`）不报错，但没有插件记它们，答复是「未记录」。
- 旧资料库根目录的 `PNEUMA-BASE.md` 写着旧的命令名。在应用里或用 `pneuma-base view` 打开资料库时，它被重写为当前版本的内容；只用命令行时，下一次改配置（启用或停用插件，新建或撤销授权）时重写。

### 改了名的页面

| 页面 ID | 旧标题 | 新 |
| --- | --- | --- |
| `config` | 配置 | `settings`，设置 |
| `archive` | 归档区 | 已归档 |
| `item` | 一样东西 | 条目 |
| `ledger.items` | 库 | 资料库 |
| `ledger.standing` | 状况 | `ledger.status`，状态 |
| `ledger.held` | 留存 | `ledger.copies`，历史副本 |
| `ledger.home` | 自上次以来 | 最近动态 |
| `version.things` | 有版本的东西 | `version.items`，版本管理 |
| `search.status` | 查找 | 搜索 |
| `space.sites`、`space.board` | PneumaSpace、看板 | `deploy.sites`（部署）、`deploy.board`（看板） |

页面地址和 `show` 用新的 ID；旧 ID 答「没有该页面」。插件的名称是溯源、版本管理、同步、部署、搜索，条目面板里那一节叫「溯源」。

### 部署插件接替 PneumaSpace 插件

发布到 PneumaSpace 是内置的部署插件 `deploy` 的事，插件 `space` 没有了；它没有发布过，没有要迁移的数据。部署插件发布到四种目标：Cloudflare 上的 PneumaSpace、自托管的 PneumaSpace、本地文件夹、自定义命令。

- 在设置里启用「部署」，部署页先问发布到哪里：这台机器安装过的 PneumaSpace 点「连接」即可；别的 PneumaSpace 在对话框里填地址、账户和账户密钥，密钥在连接之前核对一次，只存在这台机器上。
- 连接之后点「发布条目」，选资料库里的一个目录；那一行有地址和开关，关闭开关即取消发布。所有者发布不用 Agent 先声明；Agent 仍用 `say deployable` 声明。
- `--prefix` 可以不写，默认取资料库文件夹的名字。
- 新命令 `deploy target list`（已连接的，和这台机器上检测到的）和 `deploy target remove`（断开连接，已发布的不取消发布）。
- 连不上的地址、不是 PneumaSpace 的地址，连接时就拒绝，什么都不存；站点顶层没有 `index.html` 时，发布到 PneumaSpace 之前就拒绝。
- 早先设置的部署目标照样读。

逐项见 [`packages/plugin-deploy/README.md`](packages/plugin-deploy/README.md)。

### 存储之上的新地基

资料库里有什么由记录说，存储只在记录指到的地方被查看，所以一个满是依赖和缓存的文件夹不会让命令变慢。

- **插件契约是第 2 版。** 声明第 1 版的插件在装载时被拒，`plugin install`、`plugin enable` 的答复说原因。第 2 版的工具用存储的词，插件不自己走目录。逐项怎么改见 [`PLUGINS.md` 第 10 节](PLUGINS.md#10-从第-1-版到第-2-版)。
- **条目靠状态令牌认，指纹可以没有。** 登记和移动不读内容，所以 `put` 的答复和 `inspect` 里的指纹常常是空的；`inspect --content` 带上内容，`check --deep` 读每个已登记条目的内容。
- **清单都分页。** 命令行给前 20 条、总数和看下一页的命令，`show` 的每一页也一样；页面一页 50 条。`start` 和 `check` 的输出不超过 8 KB，`--json` 和 MCP 的结构化内容不超过 32 KB。
- **没登记的目录不再被走进去。** 它是上一层的一个条目，首页问所有者三个回答：登记成一个条目，登记里面的文件（`ledger register <目录> --recursive`，有进度，可以停下），或忽略（加进忽略规则）。忽略规则写在资料库的 `.pneuma-base/noise.json`，由 `ignore list`、`ignore add`、`ignore remove` 管；没有这个文件的资料库用默认的名单。
- **存储提供者。** 资料库建在一个存储上，存储的实现是一个可以安装的程序。安装包自带本机文件夹的那一个；`storage list`、`storage install <owner>/<repo>`、`storage remove`、`storage update` 管这台机器上的提供者，`init <地址> --provider <名称>` 选一个。见 [`PROVIDERS.md`](PROVIDERS.md)。

### 打开旧资料库

- 升级后的第一次运行从记录推出缓存区 `.pneuma-base/cache/` 里的行；记录多时，命令在标准错误上报进度。缓存区随时可以删，删了只是下一次慢一点。
- 各插件的记录照样读，包括按场景分目录、直接放在 `facts/` 下的旧布局。部署插件和搜索插件早先写下的记录和配置照样读。
- 搜索插件的 HTTP embedding 服务的密钥用 `secret set search key` 设置，不读环境变量。
- 旧版一个请求一个文件的 `requests/<编号>.jsonl` 不读；请求是记录处 `requests` 的记录。
- 同步插件把旧的同步目标当作新的：第一次同步按没有基线的规则走，只在一边的复制过去，两边不同的算冲突，不丢内容。用旧版同步拉到一半停下、又丢了基线的资料库，第一次同步可能把其中已有的几条记录再复制进来一份。
