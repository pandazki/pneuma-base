# 翻译产品的文字

产品说三种语言：简体中文、日本語、English。代码里写的中文是源文，也是查翻译的键；日文和英文在各单元的 `src/locales/ja.ts`、`en.ts` 里。写给 agent 读的认知段是文件，译文在同一目录的 `ja/`、`en/` 下。这一份写给改产品文字和翻译的人。每个进程用哪种语言、怎么定，见 `ARCHITECTURE.md`「语言」。

## 怎么做

1. 写代码时，产品显示和打印的每句话都写成 `` tr`…` ``，中文照 `CONTEXT.md` 第 8 节写。插值照常写：`` tr`已连接 ${n} 个 Agent` `` 的键是 `已连接 {0} 个 Agent`。一句话写成一个 `tr`，不拆成几段拼。
2. `node scripts/i18n.mjs sync`：各单元的目录按代码里出现的顺序重写，已有的译文留着，新的键留空，代码里不再有的键删掉。每组键前的注释是说它的文件。
3. 在 `ja.ts`、`en.ts` 里填上新键的译文。
4. `node scripts/i18n.mjs check`：有没译的键、译文丢了或多出占位符、目录过时、代码里有没经过 `tr` 的中文、认知段缺了译文或 `{{…}}` 标记对不上、插件自己画的页（`ui/*.html`）在注释以外有中文，就失败。`pnpm lint` 跑它。页上的字由插件经 `tr` 写好，放进块的 `data`。

不是文字的中文（别的文件要替换的标记 `{{授权的名字}}` 这类）列在 `scripts/i18n.mjs` 的 `DATA` 里。

读键、读写目录、查漏译的是 sdk 测试工具里的 `packages/sdk/src/testkit/languages.ts`；`scripts/i18n.mjs` 只多管产品自己的事（各个单元、Mac 应用的 Swift、包 `tr` 的改写和 `tr` 外的中文）。第三方插件用同一份代码：`npm run i18n` 和符合性检查的 `languages`，见 `PLUGINS.md`「三种语言」。

## 占位符和数

- `{0}`、`{1}` …… 是代码插进来的值。译文要有源文的每一个，不能多；顺序按译文的语言排。
- 英文的单复数：`{0|item|items}` 在 `{0}` 的值是 1 时取 `item`，否则取 `items`。例：`{0} {0|item|items}`。日文和中文不用。
- 键里出现的命令、开关、路径、产品名、反引号里的代码、`{{…}}` 标记，照原样留。

## 用词

同一样东西在三种语言里各只有一个叫法，页面、命令行、说明、MCP 一致。下表是固定的；表里没有的，先看已有的译文怎么说。

| 中文 | English | 日本語 |
| --- | --- | --- |
| 资料库 | library（页名 Library） | ライブラリ |
| 条目 | item | アイテム |
| 导入 / 生成 | imported / generated | インポート / 生成 |
| 来源 | origin | 出所 |
| 原始来源 | original source | 元の出所 |
| 溯源（插件） | Provenance | 来歴 |
| 依据 | basis（标题 Based on） | 根拠 |
| 外部依据 | external basis | 外部の根拠 |
| 执行者 | actor | 実行者 |
| 场景 | scene | シーン |
| 会话 | session | セッション |
| 任务 | task | タスク |
| 决策 | decision | 決定 |
| 备注 | note | メモ |
| 历史副本 | copy（复数 copies） | 履歴コピー |
| 归档 / 取消归档 | archive / unarchive | アーカイブ / アーカイブ解除 |
| 已归档 | archived | アーカイブ済み |
| 登记 / 未登记 | register / unregistered | 登録 / 未登録 |
| 自动登记 | auto-registered | 自動登録 |
| 外部修改 | external change | 外部での変更 |
| 忽略规则 | ignore rule | 無視ルール |
| 所有者 | owner | 所有者 |
| 我（页面上指所有者） | me | 自分 |
| Agent | agent（标题和句首 Agent） | エージェント |
| 授权 | grant | アクセス権 |
| 授权名称 | grant name | アクセス権名 |
| 区域 / 子文件夹 | area / subfolder | 領域 / サブフォルダ |
| 只读 / 读写 | read-only / read-write | 読み取り専用 / 読み書き |
| 配对 / 配对码 | pairing / pairing code | ペアリング / ペアリングコード |
| 请求 | request | リクエスト |
| 批准 / 拒绝 | approve / decline | 承認 / 拒否 |
| 允许 | allow | 許可 |
| 待处理 | pending | 対応待ち |
| 最近动态 | recent activity | 最近のアクティビティ |
| 快速开始 | Quick start | クイックスタート |
| 说明（`PNEUMA-BASE.md`；作字段时同） | description | 説明 |
| 技能 | skill | スキル |
| 插件 / 启用 / 停用 | plugin / enable / disable | プラグイン / 有効にする / 無効にする |
| 已启用 / 已停用 | enabled / disabled | 有効 / 無効 |
| 开启 / 关闭（开关的取值） | on / off | 有効 / 無効 |
| 认知段 | cognition section | 認知セクション |
| 打开规则插件 / 打开规则 | launch adapter / launch rule | 起動アダプター / 起動ルール |
| 部署 | Deploy（动作 deploy） | デプロイ |
| 部署目标 | deploy target | デプロイ先 |
| 发布 / 取消发布 | publish / unpublish | 公開 / 公開停止 |
| 已发布 / 待发布 / 待取消发布 | published / pending publish / pending unpublish | 公開中 / 公開待ち / 公開停止待ち |
| 同步 | sync | 同期 |
| 版本管理 | Versions | バージョン管理 |
| 搜索 | search | 検索 |
| 统计 | Stats | 統計 |
| 看板 | Board | ボード |
| 活动 | Activity | アクティビティ |
| 首页 | Home | ホーム |
| 文件 | Files | ファイル |
| 设置 | Settings | 設定 |
| 配置 | settings | 設定 |
| 默认 | default | デフォルト |
| 查看方式 | view | ビュー |
| 存储 / 存储提供者 | storage / storage provider | ストレージ / ストレージプロバイダー |
| 本机文件夹 | local folder | ローカルフォルダ |
| 目录 / 文件夹 | folder | フォルダ |
| 工作目录 | working directory | 作業ディレクトリ |
| 本机 | this machine | このマシン |
| 密钥 | secret | シークレット |
| 账户密钥 | account key | アカウントキー |
| 连接 / 断开连接 | connect / disconnect | 接続 / 接続解除 |
| 已连接 / 未连接 | connected / not connected | 接続済み / 未接続 |
| 新建授权 / 撤销 | new grant / revoke | アクセス権を作成 / 取り消し |
| 命令行 | command line | コマンドライン |
| 页面 / 管理界面 | page / management UI | ページ / 管理画面 |
| 面板 | panel | パネル |
| 桌面面板 | desktop panel | デスクトップパネル |
| 外观 | Appearance | 外観 |
| 语言 | Language | 言語 |
| 跟随系统 | Use system setting | システムに合わせる |

不译：MCP、CLI、URL、ID、token、embedding、PATH、JSON，产品名（Pneuma Base、PneumaSpace、Claude Code、Codex、Cursor、Claude Desktop、Cloudflare），命令和开关的英文名。

## 句子

三种语言共用 `CONTEXT.md` 第 8 节的规矩：通行的功能措辞；操作是「动词 + 宾语」，对话框的标题和确认按钮重复这个动词；陈述事实，书面语，不对读者说话，不带语气词；图标按钮的文字在悬停提示里。

**English。** 标题、按钮、菜单用句首大写（Connect agent、Recent activity），不是每词大写。状态写 Connected、Not set、Pending、No records。句子完整、简短，美式拼写。中文用「」引起的界面名称，英文用双引号 "…"。不写 please；源文是给 agent 的指令时，用祈使句。

**日本語。** 标签、按钮、菜单用名词或动词的基本形（接続、削除、アーカイブ）；句子用です・ます体（接続しました。アイテムはありません。）。标点用全角的 、。和「」。日文和英文、数字之间的空格照源文。命令行 `--help` 的命令说明和参数说明用常体，以动词基本形或名词结尾（アクセス権を作成する、所有者のみ実行可能），一条里不混用です・ます。文件的量词是「個」（{0} 個のファイル）。

## 认知段

`packages/<包>/cognition/` 下的 `.md`、`.txt` 是写给 agent 的说明的各段，进程按语言读 `<名>`、`ja/<名>` 或 `en/<名>`（sdk 的 `localizedText`）。译文和源文一段对一段：标题层级、表格、代码块、命令示例都在；命令示例里的尖括号提示和中文的示例值译出来，命令和开关不动；`{{授权的名字}}` 这类标记原样留着，内核拼说明时替换它们。
