// Japanese for packages/viewer/src. Keys are the Chinese in the code, in the order it says them; node scripts/i18n.mjs sync keeps them in step.
import type { Catalog } from '@pneuma-base/kernel'

export default {
  // server/agent.ts
  "此目录不是 Pneuma Base 资料库，无连接指引。请所有者先在管理界面中将其初始化为资料库。": "",
  // server/index.ts
  "管理界面未构建。请在 pneuma-base 仓库中运行 pnpm build。": "",
  // server/summary.ts
  "{0} 不在资料库内容范围内。": "",
  "{0} 超出当前授权范围。": "",
  "文件不存在：{0}": "",
  "{0} 已存在内容不同的条目，未作修改。": "",
  "原路径 {0} 已存在文件，未作修改。": "",
  "未执行（{0}）：{1}": "",
  "插件 {0} 出错：{1}": "",
  "已归档：{0} → {1}": "",
  "{0} 已归档，未移动": "",
  "已取消归档：{0} → {1}": "",
  "{0} 未归档，未移动": "",
  "已添加 {0}": "",
  "{0}：{1}": "",
  "已撤回请求": "",
  "已提交请求": "",
  "完成。": "",
  "{0}。": "",
} satisfies Catalog
