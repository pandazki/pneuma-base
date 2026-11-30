// English for packages/plugin-pneuma-skills/src. Keys are the Chinese in the code, in the order it says them; node scripts/i18n.mjs sync keeps them in step.
import type { Catalog } from '@pneuma-base/kernel'

export default {
  // collect.ts
  "作品收录失败": "Work could not be collected",
  "已保存的作品仍可使用。收录会自动重试。": "Saved works are still available. Collection will retry automatically.",
  // gallery.ts
  "{0}（首帧）": "{0} (first frame)",
  // index.ts
  "自动收录本机 Pneuma Skills 的作品和来源": "Automatically collect works and their sources from Pneuma Skills on this Mac",
  "## Pneuma Skills：会话作品\n\n此资料库已启用**Pneuma Skills**插件。打开资料库时，会自动保存本机 Pneuma Skills 会话中的作品。条目记录模式和会话来源，可从来源继续原会话。": "## Pneuma Skills: Session works\n\nThis library has the **Pneuma Skills** plugin enabled. While the library is open, it saves works from local Pneuma Skills sessions. Each item records its mode and the session you can resume.",
  // ingest.ts
  "资料库中的作品已被单独修改：{0}": "The library copy has been edited separately: {0}",
  // presentation.ts
  "在 Pneuma Skills 中继续": "Continue in Pneuma Skills",
  "在 Codex 中打开原对话": "Open the original conversation in Codex",
  "模式": "Mode",
  "项目": "Project",
  "会话": "Session",
  "内容集": "Content set",
  "创建时间": "Created",
  "后端": "Agent backend",
  "任务": "Task",
  "交接摘要": "Handoff summary",
  "来源模式": "Source mode",
  "建议文件": "Suggested files",
  "关键决定": "Key decisions",
  "暂无作品预览": "No preview available",
  "可在 Pneuma Skills 中打开原会话查看作品。": "Open the original session in Pneuma Skills to view this work.",
  "作品信息": "Work details",
  "无法读取作品信息": "Work information unavailable",
  "全部原始文件（{0} 个）": "All original files ({0})",
  "作品文件": "Files in this work",
  // site-tabs.ts
  "站点": "Sites",
} satisfies Catalog
