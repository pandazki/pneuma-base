// Japanese for packages/plugin-pneuma-skills/src. Keys are the Chinese in the code, in the order it says them; node scripts/i18n.mjs sync keeps them in step.
import type { Catalog } from '@pneuma-base/kernel'

export default {
  // collect.ts
  "作品收录失败": "作品を収録できません",
  "已保存的作品仍可使用。收录会自动重试。": "保存済みの作品は引き続き利用できます。収録は自動で再試行されます。",
  // gallery.ts
  "{0}（首帧）": "{0}（先頭フレーム）",
  // index.ts
  "自动收录本机 Pneuma Skills 的作品和来源": "この Mac の Pneuma Skills の作品と出典を自動収集",
  "## Pneuma Skills：会话作品\n\n此资料库已启用**Pneuma Skills**插件。打开资料库时，会自动保存本机 Pneuma Skills 会话中的作品。条目记录模式和会话来源，可从来源继续原会话。": "## Pneuma Skills：セッションの作品\n\nこのライブラリでは**Pneuma Skills**プラグインが有効です。ライブラリを開くと、この Mac の Pneuma Skills セッションで作った作品が保存されます。各項目にモードと元のセッションが記録され、そこから作業を再開できます。",
  // ingest.ts
  "资料库中的作品已被单独修改：{0}": "ライブラリに保存した作品が個別に編集されています：{0}",
  // presentation.ts
  "在 Pneuma Skills 中继续": "Pneuma Skills で続ける",
  "在 Codex 中打开原对话": "Codex で元の会話を開く",
  "模式": "モード",
  "项目": "プロジェクト",
  "会话": "セッション",
  "内容集": "コンテンツセット",
  "创建时间": "作成日時",
  "后端": "Agent バックエンド",
  "任务": "タスク",
  "交接摘要": "引き継ぎ概要",
  "来源模式": "元のモード",
  "建议文件": "参照ファイル",
  "关键决定": "主な決定事項",
  "暂无作品预览": "プレビューはありません",
  "可在 Pneuma Skills 中打开原会话查看作品。": "作品を見るには、Pneuma Skills で元のセッションを開いてください。",
  "作品信息": "作品情報",
  "无法读取作品信息": "作品の情報を読み込めません",
  "全部原始文件（{0} 个）": "すべての元ファイル（{0} 件）",
  "作品文件": "作品のファイル",
  // site-tabs.ts
  "站点": "サイト",
} satisfies Catalog
