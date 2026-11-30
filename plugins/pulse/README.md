# pulse：资料库的活动热度

Pneuma Base 插件。每次有条目被添加到资料库（登记、添加、换新内容）或被归档，记一笔：谁、什么时候、哪个条目。移动、取消归档、已经在归档区的再归档不算。

- 管理界面的「活动热度」一页（`pulse.heat`）：最近 30 天每天的次数画成格子（`src/ui/heat.html`，颜色只用界面给的变量，跟着深浅色走），下面按执行者列出次数，最后是「清空记录」按钮。
- 所有者命令 `pulse clear`：清空全部记录。它是 `destructive`：agent 的会话里被拒绝；终端里要输入 `yes`；界面里先问一句。
- 认知段告诉 agent 它的添加和归档会被记下，只有所有者能清空。

## 存储

记录在资料库的记录处（`ctx.tools.storage.records`），用 sdk 的 `recordStore`，只追加：两个记录库，每条带着库名（`store`）。

| 记录库 | 一条是 |
| --- | --- |
| `activity` | `{ what: 'put' \| 'archive', path }`，加上 `id`、`at`、`actor`、`session` |
| `clears` | `{ cleared: true }`，加上同样的信封 |

存储把它们写在 `<库>/.pneuma-base/pulse/facts/` 下。`recordStore` 也读插件自己的地方里 `activity/`、`clears/` 两个目录下的记录。

清空不删记录（规范 3.7 不许改写、删除自己目录里已有的文件）：它写一条清空记录，`at` 不晚于最近一次清空的活动都不再算。同步过来的旧记录也一样不算。登记一个目录这一层的散文件时，每个文件算一次。

按天分组用的是跑视图的进程（`pneuma-base view`）所在机器的本地时区。

## 三种语言

插件跟着产品说简体中文、日文或英文。代码里的字用中文写在 `tr` 模板里（`src/tr.ts`），日文和英文在 `src/locales/ja.ts`、`src/locales/en.ts`；认知段的译文是 `src/ja/cognition.md`、`src/en/cognition.md`。日期（格子的月份、星期、某一天）由 `Intl` 按产品的语言排。自己画的页不写字：页上的每个字都由插件写好放在块的 `data` 里。

改了字之后运行 `npm run i18n`，把新的空键填上。`npm test` 按当时的语言跑：`PNEUMA_BASE_LANG=ja npm test` 用日文跑插件自己的测试。

## 命令

```sh
npm install
npm run i18n             # 按代码重写两个语言目录，新的键留空
npm test                 # 构建，跑符合性检查和 test/plugin.test.ts
npm run install-local    # 安装到 $PNEUMA_BASE_HOME/plugins/pulse/（只有所有者能做）
pneuma-base plugin enable pulse --library <资料库目录>
```

规范在 `node_modules/pneuma-base/PLUGINS.md`。
