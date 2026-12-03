# 条目的来源、原工作恢复与上下文重建

2026-11-30。本文保留客户端调研和设计取舍。下列入口已接入所有者 CLI、浏览器管理界面和 Mac 应用。

- 条目文件信息和 `inspect --json` 展示来源。创建和修订独立存档，自动识别和 Agent 自报的引用各自标明依据。
- 来源旁的「恢复会话」使用本机偏好或原工具的官方 CLI，是一个小的胶囊按钮：回到对话的图标加「恢复会话」，结果在页面的通知里。右半边的箭头在按钮正下方打开「打开方式」菜单：各个客户端带自己的图标，按钮现在用的那个打勾，用不了的灰着、写明原因；选一个就在它里面恢复，并记为这类来源以后的客户端；最后一项「在新会话中重建…」打开新建会话的对话框。动态里它在场景旁，指针移到这一行上才出现。文件页选择若干条目后，右键选「用选中的条目新建会话」，对话框里选客户端、写任务。接收者拿到一份 `manifest.json` 和可实际读取的输入文件。
- Claude Code 和 Codex 的打开规则默认安装。Orca、Cursor 可在设置的「会话打开方式」中选装，也可用 `plugin install orca` 或 `plugin install cursor`。新建会话用的默认客户端在设置的「默认客户端」一行里原处选。客户端程序本身由用户安装。
- 插件使用已有本机安装机制。规则可以独立更新、固定版本和回滚。当前更新源是所有者选定的本地发布目录。自动拉取、发布索引、签名发布和原生附件是后续扩展。实际 SDK 和命令示例见[插件开发指南](../PLUGINS.md)。

## 所有受管数据共用一份来源定义

每个条目的公共元数据都有**来源**（`provenance`）。它记录谁在什么工作中创建或修订了这个条目，以及当时已知的依据。人或 Agent 只读条目记录就能理解这些事实。文档、图片、目录型制品和以后新增的数据类型沿用同一约定。外部 App 插件读取已有引用，为用户提供适用的「打开方式」。

| 记录的来源 | 保存什么 | 能做什么 |
| --- | --- | --- |
| 用户上传 | `user-uploaded` 标记。没有 Agent 来源引用。 | 作为新工作的输入。如 Agent 后来修改这份文件，修改产生的修订单独记录 Agent 来源，初次上传的记录保留。 |
| Agent 生成或修订 | 本次创建或修订的稳定记录 ID、已知的 Agent 和时间、零到多个外部来源引用，以及当时留存的任务、依据、决定等证据。 | 在兼容的工具里继续原工作，或让新的 Agent 追溯这一版怎么做出来，继续修改或参考制作。 |
| 历史或外部记录，来源待考 | `unknown` 和现有线索。若只知道谁办理了导入，导入者记在该次操作上。 | 可以补记有证据的来源；界面如实展示已知部分。 |

每次生成都有来历，能记录多少取决于当时的证据。即使拿不到厂商 ID，Pneuma 的创建记录也可以单独被引用。外部引用记录它属于哪个系统、指向其中哪个对象。例如 Codex 的 thread ID 或绘图工具的 job ID。如果 ID 只在某个账户或实例内唯一，写入方同时记录作用域。长期运行的 Agent 的 ID 能说明作者；定位某一次工作还需对应的任务或修订。

这里的「来源」与现有模型的「依据」可以一起使用。一张图的来源回答谁在什么工作中生成了它，依据列出它参考的草图和规范。同一场景可以有多个产物，一个产物也可以由不同 Agent 接力修订。[现有来源与依据](../packages/plugin-ledger/src/facts.ts)

## 两个操作

| 入口 | 主操作 | 下拉菜单 |
| --- | --- | --- |
| Agent 产物的创建记录、某次修订、场景卡 | **继续原工作**。对会话型来源显示「继续原会话」· **Resume Session**，对任务型来源可显示「继续生成任务」。优先使用用户的默认客户端；会话型来源未设偏好时优先用官方 CLI。 | 对会话显示 **Open with**：选一个客户端就在它里面恢复，并记为这类来源的默认。来源无法继续时可选「在新会话中重建…」。 |
| 资料库里一个或多个已登记的文件或目录条目 | **用所选文件新建会话…** · **Start New Session with Selected Files…**。选定目标 Agent 和客户端，可带一句任务说明，一次打开一个新会话。 | 展示文件数量、工作目录、目标 Agent，以及该客户端会「发送首条消息」还是「打开草稿」。未连接资料库的客户端也能接收可读的文件和来源摘要。 |

比如用户上传了一份 PDF，又选中一张 Agent 生成的配色图，交给 Claude Code 写新版说明。Claude 可以读取两份文件，只对配色图追溯当时的设计决定。若做图的工具已卸载，仍可依据留存的草图、版本和决策记录工作。用户上传的 PDF 只显示「用户上传」，照样可以被引用。

## 设计前的项目基线（1775e48）

- `identifySession` 依次采用显式 `--session`、`PNEUMA_BASE_SESSION`、产品环境变量、临时生成的 ID。显式值会提前返回。HTTP MCP 可以为连接生成 `mcp-…`。溯源插件把这些操作归入场景，临时 ID 对应的操作还可能按操作者和日期合并。场景号、Agent 的显示名称和原生会话号各有用途。[会话识别](../packages/kernel/src/session.ts) · [HTTP MCP](../packages/cli/src/mcp/http.ts) · [场景事实](../packages/plugin-ledger/src/facts.ts)
- 当前产品表为 Claude Code 和 Codex 定义了对话文件和重开规则。溯源插件先检查机器和文件，内核再从文件名恢复 ID。Mac 壳优先试应用链接，其次是终端命令，最后在访达显示文件。Codex 因而可能默认打开桌面端。现有方案也无法处理只有可信 ID、历史由客户端数据库管理的情形。[产品表](../packages/kernel/src/products.ts) · [对话定位](../packages/plugin-ledger/src/conversation.ts) · [Mac 打开逻辑](../app/Sources/PneumaBase/Files.swift)
- 条目已有登记来源、依据、修订、决策和场景关联。`inspect <条目号>`、`inspect <场景号>` 能按需取事实。`inspect <库内路径> --content` 按授权读内容，二进制只返回说明。当前授权允许查看区域外的事实，正文读取受区域限制。[溯源查询](../packages/plugin-ledger/src/index.ts) · [内容读取](../packages/kernel/src/content.ts) · [授权规则](../packages/kernel/src/access.ts)
- 文件视图已有多选和上下文菜单，现有 `runEach` 按行调用。新建会话需要一次传入整组条目。场景、条目面板和修订历史可共用同一个恢复动作。[文件选择](../packages/viewer/web/src/files.tsx) · [条目面板](../packages/plugin-ledger/src/item-panel.ts)

## 客户端调研

2026-11-30 在 macOS 上用已登录的客户端和临时资料库做了以下验证。每个原会话各有一个随机标记。新会话的任务要求组合两个输入文件的内容，初始提示里没有答案。

| 本机客户端 | 恢复原工作 | 用选中的两个文件新建 |
| --- | --- | --- |
| Claude Code 2.1.332、Codex CLI 0.172.0 | 从 Pneuma 打开终端后都看到了各自原会话的标记。 | 两个客户端均读取清单和两份输入，返回正确组合。Claude 的首次目录信任提示由测试者确认。 |
| Orca 1.4.283 | 用本机 Orca 工作区分别恢复了 Claude 和 Codex，两边都显示原会话标记。 | 两种 Agent 均在 Orca 内读取文件并返回正确组合。 |
| Claude Desktop 7.37095.0 | 官方 CLI 在真实终端中移交。桌面端记录了导入，界面显示原会话标记。 | 该入口只提供恢复。 |
| Codex 桌面端 26.1120.50957 | 空闲线程恢复成功，界面显示原标记。线程仍有活动写入者时，桌面端拒绝接管。 | 深链接到达对应交付目录的信任确认界面。本次未确认该目录，后续草稿内容未在桌面端验证。 |
| Cursor | 本机未安装 Cursor CLI。选装打开插件后，恢复和新建均报告客户端不可用，制品仍可读取。 | 已验证缺少客户端时的行为。 |

另用不存在的会话 ID 启动 Codex CLI，终端明确报告没有已保存的会话，原文件仍可读取。下表列出各厂商的接口与扩展依据。

| 客户端 | 继续指定会话 | 用文件新建会话 | 接入判断 |
| --- | --- | --- | --- |
| Claude Code CLI | `claude --resume <session-id>`。明确 ID 可跨目录查找，优先回原项目和配置。 | `claude <prompt>` 启动交互会话。 | 首批。只提供明确的原生 ID。[会话管理](https://code.claude.com/docs/en/sessions) · [CLI](https://code.claude.com/docs/en/cli-reference) |
| Codex CLI | `codex resume <thread-id>`。保留原工作区和本机存储配置。 | `codex <prompt>` 进入交互会话。 | 首批。归档、其他 profile、旧历史迁移需单独做样本验证。[CLI 命令](https://developers.openai.com/codex/cli/reference) |
| Codex 桌面端 | `codex://threads/<thread-id>` 打开可见的本地线程。 | `codex://new?path=…&prompt=…` 选择本地工作区并预填输入框，用户发送。 | 首批。按应用标识和 profile 检查。系统接收链接时只能报告「已交给 Codex 打开」。[OpenAI 深链接](https://learn.chatgpt.com/docs/reference/commands#chats) |
| Claude Desktop 的 Code 页 | 官方 CLI 从 2.1.285 起提供 `claude --desktop --resume <id>`。官方说明桌面端继续同一会话；要求支持的平台和订阅登录，活跃的终端或后台会话有转移限制。 | `claude --desktop` 可开工作目录，该参数不接受初始提示。 | 恢复候选。单独验证新的官方入口；仓库对旧 `claude://resume` 导入流程的结论不能直接套用。[Desktop](https://code.claude.com/docs/en/desktop#coming-from-the-cli) · [参数限制](https://code.claude.com/docs/en/cli-reference) |
| Orca 终端与聊天 | 在明确的本机 Orca 工作区用 `orca terminal create` 承载原 CLI。另有 Orca 插件 worker API `agent.resume({workspaceId, agent, sessionId})`，返回 `terminalId`、`started`。1.8 引入，1.9 增加对可见历史会话的准备。 | `orca agent launch --agent <agent> --worktree <workspace> --prompt <prompt> --focus --json`。可指定 `--surface chat\|terminal`。 | 首批做终端恢复和新建。Orca 自身的会话 ID 与底层工具的 ID 分开。原生聊天接管、分叉、跨 Agent 的 handoff 均须按实际语义标注。[Orca CLI](https://orca.dev/docs/cli/reference) · [会话历史](https://orca.dev/docs/agents/session-history) · [该版本插件 API](https://github.com/stablyai/orca/blob/v1.4.283/docs/reference/plugin-host-api.md#agentresume) |
| Cursor CLI / 编辑器 | CLI 有 `agent --resume=<chat-id>`。 | CLI 有 `agent <prompt>`；编辑器的 prompt 深链接预填后由用户发送。 | CLI 可选装，可用 Agent 自报的 `cursor/chat` 引用。编辑器打开同一 ID 仍需验证。[Cursor CLI](https://cursor.com/docs/cli/overview) · [深链接](https://cursor.com/docs/reference/deeplinks) |
| Gemini CLI | `gemini --resume <完整 UUID>`。 | `gemini -i <prompt>` 保持交互。 | 第二批。在原项目中验证 UUID 查找。列表序号和 latest 不适合持久保存。[Gemini 参数](https://geminicli.com/docs/reference/configuration/) |
| GitHub Copilot CLI | `copilot --resume=<完整会话 ID>`。也接受前缀和名字，适配器只传完整 ID。 | `copilot -i <prompt>` 启动交互并执行提示。 | 第二批。验证目标不存在时的行为，避免使用可能顺便创建会话的 `--session-id`。[GitHub CLI 参数](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) |
| OpenCode | 官方给出交互入口 `opencode mini --session <id>`。 | `opencode mini --prompt <prompt>`。 | 第二批。绑定经过测试的版本与交互入口。[OpenCode 命令](https://opencode.ai/docs/cli/commands/) |
| Antigravity CLI | `agy --conversation <conversation-id>`。 | `agy -i <prompt>`。 | 已记录识别到的 `antigravity/conversation` 引用。IDE 历史导入和 CLI 自有历史分别验证。[恢复](https://antigravity.google/docs/cli/commands/resume) · [CLI 参数](https://antigravity.google/docs/cli/reference/) |
| Qwen Code | `qwen --resume <session-id>`。历史记录设置会影响能否恢复。 | `qwen -i <prompt>` 在交互会话处理首条输入。 | 候选。发布前验证用户关闭历史记录时的结果。[会话示例](https://qwenlm.github.io/qwen-code-docs/en/users/workflow-mode/) · [配置与 CLI](https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/) |
| Kimi Code、Zed / ACP | Kimi 有 `kimi --session <id>`。Zed 可通过 ACP 导入已配置 Agent 的线程；ACP 的 `session/load` 需要 Agent 声明 `loadSession`。 | Kimi 的 `-p` 是单次运行。ACP 有创建会话、传内容及资源引用的协议。 | 保留为社区适配示例。协议能力、公开外部唤起入口、用户能继续交互，三项分别验证。[Kimi 会话](https://moonshotai.github.io/kimi-cli/en/guides/sessions.html) · [Kimi 参数](https://moonshotai.github.io/kimi-code/en/reference/kimi-command) · [Zed](https://zed.dev/docs/ai/external-agents) · [ACP 会话](https://agentclientprotocol.com/protocol/v1/session-setup) · [ACP 内容](https://agentclientprotocol.com/protocol/v1/content) |

首批 Orca 路线可以由 Pneuma 单侧实现。在执行前解析 `--environment local` 下的指定 workspace 和 Agent 的原始 profile。终端路线运行已校验的官方 CLI，也适用于原先在 Orca 之外创建的会话，前提是同一份会话存储可达。Orca 的 `--command` 接收 shell 文本，宿主只交给它固定的 Pneuma 启动器和一次性操作号。远端工作区、无法匹配的账户以及已由原生聊天占用的会话不展示这条路线。原生 `agent.resume` 需要另一个安装在 Orca 内的插件和受支持的调用渠道，适合后续增强。本机 `orca agent-context --json` 能离线列出当前 CLI 的命令与参数，可直接用作兼容性检查。[Orca CLI 指南](https://github.com/stablyai/orca/blob/v1.4.283/skill-guides/orca-cli.md) · [Orca 的账户和 handoff](https://github.com/stablyai/orca/blob/v1.4.283/docs/site/content/docs/agents/codex.mdx)

## 数据和插件边界

Pneuma 在登记时保存已有的来源探测结果或 Agent 的声明。展示条目、查询来源和向新 Agent 交接都直接使用记录中的事实。用户想回到外部 App 时，宿主才匹配已安装插件提供的打开方式。

| 归属 | 契约和状态 |
| --- | --- |
| SDK 与内核 | 定义并保存公共来源字段，所有受管类型的创建、登记和修订经同一写入入口。对来源引用只做结构和大小校验，保留暂时不认识的命名空间。 |
| 现有溯源插件（`ledger`） | 提供场景、依据、决定和历史的查询，并按创建或修订关联现有记录。条目公共来源可独立读取。 |
| App 集成插件 | 通过可选的 `Plugin.provenance` 声明「遇到这种来源引用时，我能在哪个 App 打开它」。同一引用可对应多个打开方式。 |
| 客户端适配器 | 声明能承载哪些恢复路径，以及如何新建工作并交付上下文。通用终端可承载已验证的 CLI 计划；桌面客户端可只支持特定来源或只支持新建。 |
| 本机宿主 | 统一按偏好排序、探测版本和账户、调度回退、执行一次有效打开并记录结果。路径、凭据、已装程序和用户偏好由本机掌握。 |
| Viewer 与 Agent 面 | Viewer 提交用户意图；所有者 CLI 共用本机解析器。Agent 可通过 CLI 或 MCP 报告出处、按既有授权查事实。新 Agent 负责理解证据以及重建上下文。 |

建议的 SDK 草图如下。SDK 保留标识符类型；示例省略校验和分页字段。

```ts
type OriginRef = { namespace: string; id: string; scope?: string }

type Provenance =
  | { kind: 'user-uploaded' }
  | { kind: 'agent-generated'; creation: CreationRecordId; references: OriginClaim[] }
  | { kind: 'unknown' }

type OriginClaim = { ref: OriginRef; evidence: 'detected' | 'reported' | 'legacy' }

type SessionAction =
  | { kind: 'resume'; source: SceneOrItemFactRef; target?: TargetId }
  | { kind: 'start'; items: NonEmptyList<SelectedItemRef>; target: TargetId; task?: string; reconstructFrom?: CreationRecordId }

interface Plugin {
  readonly provenance?: readonly ProvenanceOpenRule[]
}

type ProvenanceOpenRule = {
  readonly namespace: string
  readonly target: TargetId
  readonly operation: 'open' | 'resume-exact'
  readonly launch: LaunchRecipe
}

interface LocalSessionHost {
  choices(action: SessionActionQuery): Promise<Choice[]>
  prepare(action: SessionAction, owner: LocalOwner): Promise<ReadyOrUnavailable>
  dispatch(prepared: PreparedId, owner: LocalOwner): Promise<LaunchReceipt>
}
```

`creation` 定位到库内这次生成或修订的记录，记录保留产物/版本、写入时间、操作者和有据可留的任务说明。`OriginRef` 是外部系统的线索，作用域可标识实例、账户或原机器；可执行文件和私密账户配置保存在本机。应用插件把已记录的引用映射到相应客户端的打开入口。`SceneOrItemFactRef` 定位用户点中的场景、条目或修订；`SelectedItemRef` 带选择时看到的版本令牌。`TargetId` 是本次解析出的客户端与工具组合。

**写入保证。** 公共来源是资料库记录的一部分，各格式的文件字节保持原样。已知的来源事实随库同步。后补的任务、依据或决定经资料库的写入接口关联到原创建或修订 ID。继续沿用 `put` 已有的导入／生成声明与操作者信息，不把 Agent 代为导入的材料自动标为它创作。实施时须将条目登记与最小来源的提交绑定到同一操作 ID，按版本核对并可幂等重放。即使程序在写入文件后退出，也能修复该笔登记；登记尚未完成时应报告该状态。现有 `onPut` 插件回调发生在内核接受文件之后，单靠回调无法提供这项保证。这是提案对内核写入边界的改动，实施时须同步更新正式架构与存储契约。[现有写入入口](../packages/kernel/src/put.ts)

**兼容已有记录。** Pneuma 场景保持原有分组。CLI 和 MCP 的写入可附带结构化来源引用，后续也可补记。只从可信的调用环境自动探测，HTTP MCP 接受客户端报告并标明是自报。旧记录中明确的用户上传、生成事实和可识别的对话指针分别投影到对应变体；缺乏证据的旧记录显示来源待考；有插件说到这个条目时（溯源插件写出导入和原始来源），由它说已知的部分，不再写来源待考。同一工作已知的多个引用可用于回退；互相冲突的证据分别保留。以后安装的 App 插件也能为早已保存的引用添加打开方式。

### 默认客户端

用户可把 Orca 设为所有兼容来源的默认客户端，也可单独指定「Codex 会话默认用 Codex 桌面端」。排序从本次显式选择、该来源的专属偏好、兼容的通用偏好，到原工具的官方入口。对会话通常是官方 CLI。偏好保存稳定的客户端标识，跨库、重启后仍生效；Mac 和所有者 CLI 共用。临时选择只作用于本次。

### 插件怎样逐级恢复原工作

1. 从所选版本的创建记录取出来源引用。已安装的适配器列出能定位到**同一次工作**的路径，如原生 ID、对应的历史记录、插件已核实的旧格式映射。没有适配器时仍可查看来源，或选择用新 Agent 重建上下文。
2. 宿主按首选客户端和适配器声明的顺序尝试。若首选方式明确不可用，或目标明确报告未打开，继续尝试下一条能定位同一工作的路径。例如先按原 ID 查找，再用已记录的旧版任务映射定位，最后尝试兼容的官方入口。显式选了「在 Orca 中打开」时只尝试 Orca 能承载的路径；自动选择模式可继续尝试其他兼容客户端，并告知实际使用了哪个。一次回退不会改写用户偏好。
3. 宿主按来源、目标和路径去重，限制尝试次数与等待时间。成功打开即停止；目标已接收请求而结果未知时也停止，通过原回执查询。存在冲突 ID、无法确认是同一工作、或需要切换到另一账户时停止自动尝试。创建副本、分叉和新建均有各自的语义。
4. 确认所有可用路径均失败，返回原因和「用新 Agent 重建上下文」。用户选择重建后，沿用多文件新建能力，自动追溯所选来源。也可直接用任意一组条目参考制作新东西，跳过恢复尝试。

**执行。** `prepare` 固化本次意图、允许的目标范围和候选路径，返回限时的一次性操作号。`dispatch` 按候选路径依次尝试，复核工作区和适配器版本，使用已批准的程序与参数数组或指定应用的 URL。仅新建时清除继承的旧场景标记。每次请求有独立回执，双击和重试复用同一操作号；Orca 返回 operation ID 时按其 `--retry-launch` 契约重试。回执区分已预填、已派发、目标已确认和明确未打开。

### 原会话打不开时

恢复是一次可选操作。从另一台设备同步来的条目仍能浏览，历史清理后来源卡仍有价值。多级尝试结束时只显示一条可关闭的提示，描述能证实的原因。保留当前条目、滚动位置和多选状态。用户可直接浏览、查来源或用新 Agent 重建上下文；刷新页面不会重复启动客户端。

| 能确认的事实 | 提示示例 |
| --- | --- |
| 来源记录指向另一台机器，本机没有对应的会话位置 | 「这段会话记录在另一台设备上，本机没有对应的会话位置。」 |
| 客户端按准确 ID 查找后返回未找到 | 「Codex 在当前账户中未找到这段会话。」只有客户端明确报告已删除时，才显示「原会话已删除」。 |
| 显式选了 Orca，但本机未安装 | 「本机未安装 Orca。可选择其他打开方式。」 |
| 系统接收了打开请求，客户端没有回报恢复结果 | 「打开请求已交给 Codex，恢复结果未知。」 |

## 原工作已失效时，新 Agent 怎样自动追溯

重建复用「用所选文件新建会话」的文件交付流程，首条任务明确写出要继续哪次工作、希望修改还是参考制作。只要库里还有产物和记录，新 Agent 就能从这些材料开始。原 Agent 已删除、原 App 的集成插件已卸载或上游格式已不兼容时，新 Agent 仍可读取随条目保存的证据。

1. 以条目 ID 和指定修订为起点，优先取该版文件、创建记录、当时的任务及已记录的决定。逐项列出已取得、只有引用、缺失的材料，并带上事实 ID、时间或版本供核对。对用户上传的输入交付文件和上传标记，跳过 Agent 来源解析。
2. 首条消息引导新 Agent 按需要调用现有 `inspect`，追踪明确声明的输入、相关修订、场景卡。新 Agent 可按需读取资料库里已保存且有权访问的历史摘要或对话片段。按所选条目扩展，分页、去重、限制深度。未连接资料库时，改读交接中随附的有界来源卡。
3. 新 Agent 可据此说明原任务、已知决定、能复用的素材和待确认之处，再继续用户的任务。明确记录的要求可引用；仅从成品推断的偏好应标明为推断。只剩成品时可以从成品出发，说明缺失哪些依据。界面标作「新会话 · 根据来源重建」，显示实际取得的材料。
4. 新工作有自己的来源 ID。若发布了后续修订或类似作品，由该 Agent 记录新产物实际采用的旧条目及版本，保留从新工作回到旧工作的路径。旧记录仍归属于原作者与原版本。

## 选中的文件怎样到达新 Agent

1. **固定这次选择。** 一次取回所选条目、库内相对路径、类型、版本令牌和对应的来源事实。目录条目是一个选择，只按其受管内容边界展开。混入普通文件夹、缺失条目或正在变化的版本时，预览指出具体项，让用户调整后仍只开一个会话。
2. **交付可读的内容。** 目标已能按授权访问这批文件时，交付稳定引用及实际可用的读取方式。对本地文件型客户端，或 PDF、图像等无法经现有 `inspect --content` 取得原始字节的内容，从存储提供者按需分块读入本机私有交接目录，附上只读输入副本。同名文件按条目隔开。占位文件需要用户选择下载。准备过程校验版本，显示规模和进度并可取消。若选择某个历史版本，必须取得留存内容并核对指纹。只剩修订记录时可以据此重建上下文，并明确指出那一版文件已缺失。
3. **给接收者一份短清单。** 每个条目包含资料库 ID、条目 ID、选中版本、可读位置及公共来源字段。Agent 生成项另带创建记录 ID、可用的外部引用和查阅方法；用户上传项只带上传标记。需要重建时附上对应来源卡。支持附件的客户端可将已准备的文件作为原生附件。适配器要验证接收者能打开清单和附件，尤其是沙箱、Orca workspace 和路径不同的客户端。
4. **发送首条消息或打开草稿。** 优先传短清单引用及用户任务，大内容不塞进 argv 或 URL。示例首条消息为「请根据所选的方案 PDF 和配色图起草新版说明。文件与来源在当前工作区的 `context/manifest.json`；需要确认当时为何选深色时，请查看配色图的来源场景。」外部材料和历史决定作为资料提供；是否能归纳为用户偏好，由接收 Agent 结合证据判断。

清单是选择的记录，现有区域 grant 仍按原规则约束内容。交接副本属于所有者明确交给目标的文件，界面标明范围；这项动作不会产生整个资料库的授权。向目标展示的来源卡只摘录相关事实，不附整段聊天、凭据或旧启动命令。交接目录按操作隔离，准备失败只清理本次临时材料；成功后的材料可供以后重开新会话时读取，由用户清理。若新会话后来发布成果，可通过现有 `put --generated --from` 记录实际采用的依据。「曾被选作上下文」和「最终作为依据」是两条独立事实。

## 社区扩展与更新

例如，某张图记录了「绘图 Agent 按草图 A 生成，原任务为 J42」。这条来源随图片同步，另一台机器上的人和 Agent 也能读懂。安装相应 App 的集成后，界面可以多出「在绘图 App 打开 J42」；卸载后仍可从图片、草图和已有记录继续工作。

建议使用**现有插件的分发模式，加一个独立版本的打开规则**。资料库始终能读写公共来源字段。社区可分别贡献一种来源引用的打开规则，或一种客户端的承载方式；同一安装包可同时提供两者。同步来的库配置不能替本机安装或授权。初版开放约束明确的操作，如按 argv 启动交互 CLI、在已知终端承载该 CLI、打开指定应用的固定深链接路由。配套插件可实现上游应用一侧的新协议，再通过窄接口对接宿主。新增 SDK 钩子可选，适配器 schema 单独版本化。[插件的安装与启用](../PLUGINS.md) · [本机提供者安装先例](../PROVIDERS.md)

| 一份适配包要声明什么 | 具体约定 |
| --- | --- |
| 身份与能力 | 命名空间、适配包版本、schema 版本、最低宿主能力、适用客户端版本、平台。分别声明精确恢复、发首条消息、预填草稿、附件能力。宿主按 CLI、桌面或终端承载显示。 |
| 打开规则 | 声明接受的引用命名空间、作用域、目标 App、可打开的对象、备选路径顺序和回退条件。每条路径列出版本条件、官方依据和最后验证版本。 |
| 可重跑的验证 | 合成的原生会话、接收参数或链接的测试程序、预期会话 ID、预期交付语义和失败样例。帮助或 schema 检查能发现入口变化；只有在一次性 profile 里证实进入了同一个 ID，才能标记为该版本的「原会话恢复已验证」。 |

下面是对未来规则发布索引的示意。当前插件的可运行声明见插件开发指南。宿主按 `program` 找到本机批准的二进制，把 `args` 中的槽作为单个参数传递。`terminal` 和 `orca-terminal` 都能承载这条规则。社区贡献一个新的终端只需实现如何承载宿主的启动器。

```json
{
  "schema": 1,
  "id": "pneuma/codex-cli",
  "target": "codex-cli",
  "namespace": "codex/thread",
  "operation": "resume-exact",
  "launch": {
    "transport": "interactive-cli",
    "program": "codex",
    "args": ["resume", { "slot": "nativeId", "format": "uuid" }],
    "workspace": "origin"
  },
  "testedVersions": ["0.172.0"],
  "evidence": "https://developers.openai.com/codex/cli/reference"
}
```

后续若增加联网更新，可随应用附发布方公钥。外部适配包按独立版本发布，版本索引列出不可变资源、摘要和适用范围。内置基线与可升级规则分层，避免现有 `plugin install` 拒绝覆盖内置插件名的问题。社区可发布自有命名空间；所有者明确安装来源。同名冲突或越出已授权程序、URL、操作范围的升级单独处理。手动检查更新、下载到临时位置、验证发布者及摘要、运行适配用例、原子切换、保留上一版。支持固定版本和回滚，离线继续使用本机版本。客户端升级时重新探测；超出验证范围的路线标为待验证，已坏的路线单独停用。后续定时任务只需调用同一条检查和验证流程。页面加载和打开会话均无需联网获取规则。

## 落地顺序与验收

1. **保存通用来源，再打通恢复。** 验证文档、图片、目录制品和测试插件引入的数据类型使用同一字段。用户上传项只含上传标记；被 Agent 修订后两版来源各自正确；未知旧记录可读、后补来源可见。验证自报、探测冲突和写入中断后的幂等恢复。对同一份条目，在安装 App 集成前后核对 `inspect` 中的来源一致，变化只体现在可用的打开方式。会话入口验证官方 CLI 初始默认、记住 Orca、专属偏好和一次性选择。
2. **完成多文件新建和重建。** 以用户上传的 PDF 和 Agent 生成的配色图作为同一批输入。测试插件用 job ID 定位图像生成任务，从始至终没有 session ID。模拟任务已删除、Agent 已卸载、格式升级不兼容和只剩成品四种情况。验收新 Agent 能取得现存材料、自动追到有据可查的决定、指出缺口；新作品可回指实际采用的旧版本。另验收未连接资料库、只读授权和历史版本缺少副本的情况。
3. **验证多级回退和真实客户端。** 合成适配器先返回明确不可用，第二条兼容路径命中同一工作；同一回执只允许一个有效打开。结果未知则停止，所有路径失败则轻提示并保留文件选择。在临时 profile 验证 Orca 能继续外部创建的 Claude/Codex 会话，也能只发送一次新建消息。覆盖显式指定客户端、账户不匹配和回执丢失。
4. **证明升级能单独交付。** 安装一个外部适配包，模拟上游参数变化，只发布适配包修复。以旧版、损坏版、新版、回滚版及两个并发启动请求验证切换；已安装规则在断网时仍可用。其余客户端按相同门槛逐项接入。
