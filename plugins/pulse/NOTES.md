# pulse 插件：做的过程记录

## 结果

- 插件项目：`pulse/`（`plugin new pulse --packages .` 生成，再改写）。`npm test` 通过：符合性检查 9 项全过（loads、names、cognition、examples、hooks、writes、cache、blocks、remove），另有插件自己的 6 个测试。
- 真装过：`PNEUMA_BASE_HOME=work/.pneuma-home`，库是 `work/trial-lib`。做了这些：`plugin install`、`init`、`plugin enable`，claude-code 和 codex 两个 agent 放入、归档、取回、挪动，开 `pneuma-base view` 看页面，`pulse clear` 分别以 agent、没有终端的主人、终端里输入 `no`、输入 `yes` 跑过。
- `work/trial-demo-lib` 是另一个库，**活动记录是我手写的**（`activity/20261001000000000-handmade.jsonl`，110 条，日期往回排，格式照着 trial-lib 里插件真写出来的那几行），只是为了截一张有内容的格子图。命令行没法伪造时间，所以没别的办法。截图在 `work/trial-shots/light.png`、`dark.png`。
- `work/trial-bin/` 是我写的辅助脚本：`owner`（去掉 agent 会话变量、用本地家目录）、`agent`、`shot.mjs`（经 CDP 驱动无头 Chrome 截图）。
- 家目录没碰。命令行装在 `work/cli/`，没有用规范第 1 节的 `npm install --global`。npm 缓存用的是环境里已经设好的 `../npm-cache`，这个目录在 work 外面，不是我选的。有一次误操作，在 `/tmp/x` 建了一个空文件，已经删掉（见下面「卡住的地方」第 6 条）。

## 设计上的决定（有几条是猜的）

1. **什么算「放进库」**：`onPut` 里 `kind` 为 `register` 或 `place` 的都算，**包括往已有路径换新内容**；`move` 不算。这是我猜的：挪动没有新东西进库，换内容可以算放入。
2. **什么算「被归档」**：`onArchive` 里 `kind === 'archive'` 且 `moved === true` 才算。取回（`unarchive`）不算，对已经在归档区的东西再归档（`moved: false`）也不算。也是猜的。
3. **清空不删文件**。这是最大的决定，见下面「规范的问题」第 1 条。`pulse clear` 往 `clears/` 追加一条清空记录，`at` 不晚于最近一次清空的活动都不再算。**原始记录文件还在磁盘上**。如果你要的「清空」是真的从磁盘上抹掉（比如出于隐私），这个实现不满足，需要你决定。
4. **`destructive: true`、`ownerOnly: false`**。规范的表格说丢数据的命令声明 `destructive`，它本身就在 agent 的会话里拒绝，所以没再加 `ownerOnly`。从实现上说，因为第 3 条，数据其实还在；但从主人和界面的角度看，清掉的东西拿不回来（没有撤回命令），所以按会丢数据的命令处理，这也是你要的。
5. **「每天」按哪个时区**：按跑 `pneuma-base view` 那个进程所在机器的本地时区分天，在服务端算好 30 个格子交给页。规范没说（见下面第 7 条）。
6. **按 agent 列**：其实是按行动者列，主人做的放入也列出来，显示成「主人」。规范没说主人的记录里 `actor.name` 是什么（见第 8 条），所以不管 name 是什么，主人一律显示「主人」。**我没有真的以主人身份放入过，再看它写下的 name**。
7. **认知段**：pulse 不需要 agent 做什么，按规范本可以写 `cognition: null`。我还是写了三句，告诉 agent 它的放入和归档会被记下、只有主人能清空、觉得记错了要告诉主人。理由是让 agent 知道自己的动作被记录。这一点可以删。
8. **视图带 `refresh: 600`**：库不变时，过了午夜格子不会自己往前挪，所以让页隔 10 分钟重取一次。规范说 `refresh` 是给读库外东西的视图的，没说别的情况能不能用。
9. 没做条目面板里的一节（`onItemView`），也没做只读的列表命令。你没要，我就没加。

## 卡住的地方

1. **无头 Chrome 截图里，自己画的页显示「插件 pulse 的页没能打开……5 秒内没有说它准备好了」**。原因是 `--virtual-time-budget` 让虚拟时间快进，界面那个 5 秒握手的计时器先到了，不是插件的错。改成经 CDP、按真实时间等 4 秒再截，就正常了。但这暴露了一个问题：`npm test` 的 `blocks` 检查只确认 `/plugin-ui/pulse/heat.html` 答 200，**不检查页真的握手成功、真的画出来**。页里有脚本错误，测试照样过。格子图画得对，是靠截图人眼看出来的，没有自动测试。
2. **在 Claude Code 里跑主人命令**：环境里有 `CLAUDECODE` 和 `CLAUDE_CODE_SESSION_ID`，`plugin install` 被以 `agent-session` 拒绝，正是规范 4.1 说的那样。照 4.1 的 `env -u …` 做就行了，这里规范写得清楚。另外，环境里已经设了 `PNEUMA_BASE_HOME=../home`，在 work 外面，我改成了 `work/.pneuma-home`。
3. **终端确认没法用管道喂**：`echo yes | script -q /dev/null … pulse clear`，结果是「出错：Aborted with Ctrl+D」，退出码 1。这句话是英文，规范要求给人看的话是中文，这是内核的问题，不是插件的。规范只说了「不在终端里以 `not-confirmed` 拒绝」，没说在终端里、但输入马上结束时会怎样。后来改用 `expect` 真的打字：`no` 得到 `not-confirmed`、退出码 2；`yes` 清空、退出码 0。
4. 管理界面的接口 `/api/view` 的参数名，我先猜成 `id`，答复是 `view is missing`，改成 `view` 才对。这不在规范里（规范只给了 testkit 的 `viewer.view`），我直接 curl 才碰到。
5. 我自己的问题：zsh 不按空格拆变量，`$O $PB …` 整个被当成一条命令名，所以改成写 `trial-bin/owner` 这样的小脚本。
6. 我自己的问题：命令开头多写了一个 `cat > /tmp/x`，它等标准输入，挂了 5 分钟，被我停掉。

## 规范没写清楚、写错或互相打架的地方

1. **插件怎样「清空自己的记录」，规范没有答案，还和规则冲突。** 3.7 说「自己目录里已有的文件不得改写、不得删」，例外只有缓存目录和整份替换的配置文件。3.4 又列出「丢数据、不能撤回的」主人命令，要声明 `destructive`。可是一个插件要丢掉自己的数据，按 3.7 根本不许删文件。规范没说 `destructive` 的主人命令能不能破这个例，也没给「墓碑记录」这种做法。加上 `sync` 自带插件会「整份地复制文件，不丢内容」，在一台机器上删掉的文件，很可能又被同步回来。所以我选了追加清空记录。另外，**`writes` 检查只跑 `readOnly` 的命令，从不跑 `destructive` 的**，所以就算我直接删文件，`npm test` 也会全过。这条规则对破坏性命令既没说清，也没查。
2. 第 8 节「装载时核对什么」里有 `keeps`（`every`、`some`），规范正文别处一个字都没提。我是从 sdk 的 `types.d.ts` 注释里才知道它跟 `revise` 有关。
3. **规范里没有挪动（move）的命令行写法。** 3.2 说一次放可以是「登记、放入、挪」，可从来没给挪动的命令。我是从 `pneuma-base --help` 的 `put <文件|目录|-|库内路径> [--to <库内路径>]` 猜出 `put notes/b.md --to notes/b2.md`，看到输出「已挪到」才确认的。`--generated`、`--imported` 是什么、为什么必填，规范也只在例子里出现，没有解释。
4. 规范第 1 节说要 `npm install --global`；没说装在本地也行。它还提到两个包文件「在 Pneuma Base 仓库的 `dist-packages/` 里」，`plugin new --help` 也说不写 `--packages` 时会去「构建这个命令行的仓库」里找。对只拿到包文件的人，这两处会把人往源码仓库引。
5. 3.5 说主人的 `actor` 是 `{ kind: 'owner' }`，没有名字；sdk 的 `RecordActor` 却要求 `name: string`。主人写的记录里 `name` 是什么，规范没说。
6. 规范没说视图代码按哪个时区算时间，也没说 `custom` 页里能不能拿到看的人的时区（`Cell` 的 `at` 倒是写明「按看的人的本地时间显示」）。按天统计的插件只能自己猜。
7. `refresh` 只说「读库外的东西的视图必须带」，没说读库里的东西、但内容随时间变的视图（比如「最近 30 天」）该不该带、带了算不算不当。
8. `onPut` 对「往已有路径放入不同内容」会不会调、调的时候 `kind` 是什么，规范的表格只说「接受了一次放」。我从类型里看到 `place` 带 `previous`，再加上真跑时会调，才确认会调。
9. 小地方：规范第 7 节的例子有 `configuration: []`，脚手架生成的 `test/conformance.test.ts` 没有这一项。

## 只能猜、没核实的

- 主人的记录里 `actor.name` 是什么（上面第 5 条），没有试。
- 两台机器同步时，清空记录和别处新写的记录能不能按 `at` 正确合并。按 recordStore 的说明应该没问题，但我没有真的同步过。`counted` 的纯函数测试覆盖了「清空之前的记录后来才同步进来」这种情况。
- 别的插件经 `ctx.tools.put` 放入时，我的 `onPut` 照样会记一笔，记在当时的行动者名下。没有试。
- 自带的 `ledger` 插件已经有一页「动态」（`ledger.activity`），和 pulse 可能有重叠。我只看到了它的视图编号，没有打开看它显示什么。

## 为了弄明白看了哪些不是规范的文件

- **sdk 的类型声明**（在 `pulse/node_modules/@pneuma-base/sdk/` 里）：`package.json`；`dist/index.d.ts`、`dist/kit/records.d.ts`、`dist/frame.d.ts`、`dist/testkit/sandbox.d.ts` 全文；`dist/types.d.ts` 读了第 1–60 行、185–424 行、560–699 行，另外 grep 了 `OwnerResult`、`OwnerCommand`、`ViewRequest`、`ViewAnswer`、`AcceptedPut` 等词。主要为了拿到 `AcceptedPut`、`AcceptedArchive`、`Envelope`、`RecordActor` 的确切形状，和 `viewer.act` 怎么用。
- **两个 tgz 的文件清单**（只看了文件名）。
- **脚手架生成的全部文件**：`package.json`、`README.md`、`scripts/build.mjs`、`tsconfig.json`、`src/index.ts`、`src/cognition.md`、`src/ui/panel.html`、两份测试。
- **命令行的帮助**：`pneuma-base --help`、`plugin new --help`、`--help --library`。
- **插件在 trial-lib 里写出的记录文件**（`.pneuma-base/pulse/activity/*.jsonl`），看格子，为了手写 demo 数据。
- **管理界面服务的接口答复**（`/api/view`、`/api/state`）和截图。
- 没读过：命令行和 sdk 的 `dist/*.js` 实现，Pneuma Base 的源码仓库，这台机器上别的同名目录。工作目录上一级的 `log.txt`、`prompt.txt`、`reply.md`，我只在第一次 `ls ..` 时看到了文件名，没有打开。

## 2026-11-30：说三种语言

### 结果

- 照规范第 6 节「三种语言」改：`src/tr.ts`、`src/locales/ja.ts`、`src/locales/en.ts`（32 个键）、`src/ja/cognition.md`、`src/en/cognition.md`、`scripts/i18n.mjs` 和 `package.json` 的 `i18n`，`scripts/build.mjs` 把 `src/ja/`、`src/en/` 拷进 `dist/`。`src/index.ts` 里给人和 Agent 读的字都经 `tr`，一句一个模板；认知段用 `localizedText` 读。
- 自己画的页（`src/ui/heat.html`）不再写字：星期、月份、每格的提示、图例、两个数的说明、最活跃的一天，都由插件写好放进块的 `data`（新的 `words`，每天加 `tip` 和 `month`）。日期用 `Intl.DateTimeFormat` 按 `LOCALE` 排。星期一栏的宽度跟着字走（「Mon」「周一」比原来的「一」宽），所以格子图改成两列的 grid，不再写死 `margin-left: 30px`。
- `test/plugin.test.ts`：期望的字按语言写成一张表（中、日、英各一份字面量），沙箱带 `env: { PNEUMA_BASE_LANG: LOCALE }`，和测试进程说同一种语言。
- `npm test` 在 `PNEUMA_BASE_LANG` 未设、`en`、`ja`、`zh` 下都是 8 项全过；符合性检查 12 项全过，`languages` 那条「只说一种语言」的提醒没有了。变异检查：把一条英文译文改错、把另一条清空，`PNEUMA_BASE_LANG=en npm test` 有 4 项失败（`languages` 报出空的键，插件自己的测试报出错的句子），恢复后全过。
- 真跑过：临时目录里的家目录和 `lib-en`、`lib-ja` 两个资料库，所有者命令都用 `env -i HOME=… PATH=… PNEUMA_BASE_HOME=… PNEUMA_BASE_LANG=…`。英文和日文各看了：启用时的答复、说明里的认知段、`--help` 里的 `pulse clear`、`show pulse.heat`、Agent 跑 `pulse clear` 被拒（`agent-session`）、所有者没有终端时被拒（`not-confirmed`）。英文在浏览器里看了深色和浅色、悬停提示，在页上点「Clear records」并确认；日文在浏览器里看了浅色和深色，在终端里用 `expect` 输入 `yes` 清空。界面服务都已停掉。

### 规范没写、没写清楚的地方

1. **规范没说产品的语言怎么定。** 「三种语言」只说「一个进程一种，启动时定（`ARCHITECTURE.md`「语言」）」，可 `ARCHITECTURE.md` 不在命令行的包里（`node_modules/pneuma-base/` 只有 `PLUGINS.md`、`LICENSE`、`templates/`、`dist/`）。`PNEUMA_BASE_LANG` 这个名字整份规范里没有出现。我是从 sdk 的 `dist/locale.d.ts` 的注释知道的：先看 `PNEUMA_BASE_LANG`，再看本机的语言文件，再看 `LC_ALL`、`LC_MESSAGES`、`LANG`，都没有就是英文。语言文件在哪个目录，注释只说「this machine」「The Mac app writes it」。
2. **第 7 节列的测试环境变量不全，也没说插件自己的测试怎样对待语言。** 第 7 节说调用的环境只从测试的环境带 `PATH`、`TMPDIR`、`TEMP`、`TMP`、`SYSTEMROOT`、`LANG`、`LC_ALL`。实测沙箱也带 `PNEUMA_BASE_LANG`：未设、`en`、`ja`、`zh` 四种下，沙箱里 `put` 的答复分别是英文、英文、日文、中文。这台机器 `LANG=en_US.UTF-8`，所以不设 `PNEUMA_BASE_LANG` 时 `npm test` 是用英文跑的；原来用中文字面量比对的测试，一加译文就会在不设语言时失败。第 7 节的示例测试也全是中文字面量。我让沙箱明确带上测试进程的 `LOCALE`，理由是测试进程读得到本机的语言文件，沙箱的家目录是新的、读不到，两边可能说不同的语言。这一条是从 `locale.d.ts` 推出来的，没有真的遇到。
3. **`plugin new` 生成的项目和规范说的不一样。** 规范说「`pneuma-base plugin new` 生成的项目从一开始就说三种」。我在临时目录用 0.10.0 生成了一个 `probe`：有 `src/tr.ts` 和 `scripts/i18n.mjs`，没有 `src/locales/`、`src/ja/`、`src/en/`；`src/index.ts` 一个 `tr` 都没用，认知段还是 `readFileSync` 读。`npm run build` 失败：`src/tr.ts` 导入的 `./locales/en.js`、`./locales/ja.js` 不存在（TS2307）。先跑一次 `npm run i18n` 生成两个空目录才能构建。包里的 `templates/blank/src/index.ts` 也是这样。
4. **`tr.ts` 的导入写 `.js` 还是 `.ts`，规范和项目自己的约定打架。** 规范的例子和模板的 `tr.ts` 写 `./locales/en.js`，别的文件写 `import { tr } from './tr.js'`。可是 `tsconfig.json` 的注释和第 7 节都说测试直接导入 `src/` 的源码，由 Node 去掉类型，相对导入写 `.ts`。照写 `.js`，测试导入 `../src/index.ts` 时就找不到 `tr.js`。我都写成 `.ts`。
5. **英文、日文认知段标题的冒号没说。** 3.1 说标题是「## <功能>：<用法>」，「中间是全角冒号」，只说了中文。我日文用全角，英文用半角 `: `，`PNEUMA_BASE_LANG=en npm test` 和 `ja` 的 `cognition` 检查都通过。
6. **第一句里的 `<title>` 是哪个。** 3.1 说「此资料库已启用**<title>**插件。」，没说是插件对象的 `title` 还是认知段的 `title`。pulse 没写插件的 `title`，认知段的 `title` 经 `tr`，三种语言都通过。没试两个 `title` 不同的情况。
7. **用词表缺几个词。** 「文字」一节写「谁做的 → 执行者」，用词表没有「执行者」的日文和英文，也没有页面上称呼所有者的「我」，没有「清空」。我猜的：执行者 → Actor、実行者；我 → Me、自分；清空 → Clear、消去。没去看管理界面自带的页在英文、日文里怎样称呼所有者。
8. **日期的写法和「文字」一节打架。** 4.5 说页「排日期」时用 `lang`；「文字」一节说中文和数字之间空一格。我用 `Intl.DateTimeFormat` 按语言排（服务端用 `LOCALE`），中文得到「11月30日」「11月」「周一」，原来插件写的是「11 月 30 日」「11 月」「一」。规范没说插件在服务端怎样排日期，也没说中文的日期要不要空格。这是中文所有者看得见的变化。
9. **几项并列怎样连，规范没给。** 原来的 `text` 写「11 月 26 日 4 次，11 月 27 日 2 次」，用「，」连。规范只给了 `sentences`（几句相接）。`Intl.ListFormat` 的中文 `unit` 样式什么都不加（`abc`），不能用。我改成每天一行。
10. **有没有句号是两个键。** 页上的状态「暂无活动」和 `text` 里的句子「暂无活动。」各一个键。我按「状态不带句号，完整的句子带」分开写，规范没说这样对不对。
11. **命令的 `summary` 后面内核会接字，规范没说。** 帮助里 `summary` 后面接「；会丢数据、仅所有者、需当面确认」这类话（英文是 `; `）。我的英文原来是 `Clear all activity heatmap records; cannot be undone`，帮助里成了 `…records; cannot be undone; loses data, owner only, …`。看了 `--help` 才改成 `…, which cannot be undone`。
12. **`recordStore` 的解析理由算不算要译的字，没说。** `parseActivity` 不通过时的理由进 `skipped`，pulse 从不显示。「译哪些」没列它。我也经 `tr`；测试只比它是不是字符串，不比字。
13. **`localizedText` 去不去 HTML 注释，没说。** 3.1 说脚手架「去掉 HTML 注释后读进来」，「三种语言」说用 `localizedText` 读。我在 `localizedText` 读出来之后照旧去注释；两份译文里没写注释。
14. 上次第 6 条（时区）：4.5 现在写了页的时区取浏览器自己的。pulse 仍在服务端按进程的时区分天，这次没改；`text` 里写明「按本机时区」。

### 卡住的地方

1. **`npm install` 没换掉旧包。** `dist-packages/` 里的两个 tgz 重建过，文件名没变。`npm install --no-package-lock` 答「up to date」，`node_modules/pneuma-base/PLUGINS.md` 和仓库根上的那份不一样。删掉 `node_modules/@pneuma-base` 和 `node_modules/pneuma-base` 再装才换掉。这是 npm 对 `file:` 的 tgz 的做法，规范没提。
2. **我自己的错：装进临时资料库的是变异检查时的构建。** 变异检查之后我恢复了 `src/locales/en.ts`，但 `dist/` 还是改错的那次构建，我把它装进了临时的资料库，`show` 里出现了「4 in the last 30 days」和中文的「清空记录」。重新构建、重新安装就对了。顺便看到：译文是空字时，那句照中文原样显示，和规范说的一致。
3. 检查和工具的字：`npm run i18n` 的输出、符合性检查的报告，在 `LANG=en_US.UTF-8`、未设 `PNEUMA_BASE_LANG` 时都是中文；`PNEUMA_BASE_LANG=en` 时 `languages` 不通过，报告是「不通过  languages」下面一行英文的「src/locales/en.ts  untranslated: "清空记录"」。
4. 自己画的页在 `<iframe sandbox="allow-scripts">` 里，从外面的页读不到它的 `<html lang>`，所以「frame.js 把页的 lang 设成产品的语言」这一条我没有核实。页上的字都来自 `data`，不依赖它。

### 为了弄明白看了哪些不是规范的文件

- sdk 的类型声明（`node_modules/@pneuma-base/sdk/dist/`）：`locale.d.ts`、`i18n.d.ts`、`tr.d.ts`、`frame.d.ts`、`testkit/languages.d.ts`、`kit/records.d.ts` 全文；`index.d.ts`、`testkit/sandbox.d.ts`、`testkit/run.d.ts`、`testkit/conformance.d.ts` 只 grep 了语言和环境变量。sdk 的包里没有 README。
- 命令行包里的模板（`node_modules/pneuma-base/templates/`）：`common/src/tr.ts`、`common/scripts/i18n.mjs`、`common/scripts/build.mjs`、`common/README.md`、`blank/_files.md`、`blank/src/index.ts`、`blank/src/ui/panel.html`、`blank/test/plugin.test.ts`。
- 在临时目录用 `plugin new` 生成的 `probe` 项目（上面第 3 条），和命令行的 `--help`。
- 没读：Pneuma Base 仓库里除 `PLUGINS.md` 以外的任何文件，sdk 和命令行的 `dist/*.js` 实现。会话启动时自动载入了仓库根上的 `CLAUDE.md` 和 `CONTEXT.md`，不是我去打开的；其中没有日文和英文的用词，上面第 7 条的几个词仍是猜的。
