// Japanese. Keys are the text in the code, in the order it says them; npm run i18n keeps them in step.
import type { Catalog } from '@pneuma-base/sdk'

export default {
  // index.ts
  "失效链接": "リンク切れ",
  "暂无失效链接": "リンク切れはありません",
  "来源文件": "リンク元ファイル",
  "行:列": "行:列",
  "链接": "リンク",
  "缺失的目标": "存在しないリンク先",
  "列出整个资料库的失效链接，包含已归档文件": "ライブラリ全体のリンク切れを一覧表示します（アーカイブ済みのファイルを含む）",
  "检查 Markdown 和 HTML 文件中的库内相对链接": "Markdown と HTML ファイル内の、ライブラリ内を指す相対リンクを確認します",
  "链接检查": "リンクチェック",
  "整个资料库共 {0} 处，包含已归档文件": "ライブラリ全体で {0} 件（アーカイブ済みのファイルを含む）",
  // scan.js
  "不是有效的文档记录": "有効なドキュメントの記録ではありません",
} satisfies Catalog
