// English for packages/viewer/src. Keys are the Chinese in the code, in the order it says them; node scripts/i18n.mjs sync keeps them in step.
import type { Catalog } from '@pneuma-base/kernel'

export default {
  // server/agent.ts
  "此目录不是 Pneuma Base 资料库，无连接指引。请所有者先在管理界面中将其初始化为资料库。": "This folder is not a Pneuma Base library, so there is no connection guide. Ask the owner to initialize it as a library in the management UI first.",
  // server/index.ts
  "管理界面未构建。请在 pneuma-base 仓库中运行 pnpm build。": "The management UI is not built. Run pnpm build in the pneuma-base repository.",
  // server/summary.ts
  "{0} 不在资料库内容范围内。": "{0} is outside the library's content.",
  "{0} 超出当前授权范围。": "{0} is outside the current grant.",
  "文件不存在：{0}": "No such file: {0}",
  "{0} 已存在内容不同的条目，未作修改。": "An item with different content already exists at {0}; nothing was changed.",
  "原路径 {0} 已存在文件，未作修改。": "A file already exists at the original path {0}; nothing was changed.",
  "{0} 位于本机的状态目录 $PNEUMA_BASE_HOME 中，其中有授权和密钥，不能添加到资料库。": "{0} is in this machine's state folder $PNEUMA_BASE_HOME, which holds grants and secrets; it cannot be added to the library.",
  "{0} 不是条目的内容，新内容会占用这些路径或将其算作内容，未作修改。": "{0} are not the item's content, and the new content would take these paths or count them; nothing was changed.",
  "未执行（{0}）：{1}": "Not done ({0}): {1}",
  "插件 {0} 出错：{1}": "Plugin {0} failed: {1}",
  "已归档：{0} → {1}": "Archived: {0} → {1}",
  "{0} 已归档，未移动": "{0} is already archived; not moved",
  "已取消归档：{0} → {1}": "Unarchived: {0} → {1}",
  "{0} 未归档，未移动": "{0} is not archived; not moved",
  "已添加 {0}": "Added {0}",
  "已撤回请求：{0}": "Request withdrawn: {0}",
  "已提交请求：{0}": "Request submitted: {0}",
  "完成。": "Done.",
  "{0}。": "{0}.",
} satisfies Catalog
