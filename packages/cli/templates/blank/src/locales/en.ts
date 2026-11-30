// English. Keys are the text in the code, in the order it says them; npm run i18n keeps them in step.
import type { Catalog } from '@pneuma-base/sdk'

export default {
  // index.ts
  "标记": "Marks",
  "不是有效的标记": "Not a valid mark",
  "列出 Agent 留下的标记，可只列出某个条目的标记": "List the marks agents left, or only those of one item",
  "库内路径": "Library path",
  "暂无标记。": "No marks.",
  "{0}：{1}（{2}）": "{0}: {1} ({2})",
  "列出全部": "List all",
  "{0} 条标记": "{0} {0|mark|marks}",
  "{0} 条标记，最近一条：{1}（{2}）": "{0} {0|mark|marks}, latest: {1} ({2})",
  "暂无标记": "No marks",
  "最近一条：{0}": "Latest: {0}",
  "条目": "Item",
  "内容": "Content",
  "执行者": "Actor",
  "时间": "Time",
  "Agent 用 say {0} <库内路径> \"<说明>\" 添加标记。": "Agents add marks with say {0} <library path> \"<remark>\".",
  "Agent 为条目添加标记，在插件页面中集中查看。": "Agents add marks to items, and the plugin's page shows them all.",
  "需指定条目和说明：say {0} <库内路径> \"<说明>\"": "Specify an item and a remark: say {0} <library path> \"<remark>\"",
  "资料库中不存在该条目：{0}": "No such item in the library: {0}",
  "已为 {0} 添加标记。": "Added a mark to {0}.",
  "页面不存在": "No such page",
  "{0} 条": "{0} {0|mark|marks}",
} satisfies Catalog
