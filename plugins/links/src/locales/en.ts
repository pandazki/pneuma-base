// English. Keys are the text in the code, in the order it says them; npm run i18n keeps them in step.
import type { Catalog } from '@pneuma-base/sdk'

export default {
  // index.ts
  "失效链接": "Broken links",
  "暂无失效链接": "No broken links",
  "来源文件": "Source file",
  "行:列": "Line:column",
  "链接": "Link",
  "缺失的目标": "Missing target",
  "列出整个资料库的失效链接，包含已归档文件": "Lists the broken links in the whole library, archived files included",
  "检查 Markdown 和 HTML 文件中的库内相对链接": "Checks relative links within the library in Markdown and HTML files",
  "链接检查": "Link check",
  "整个资料库共 {0} 处，包含已归档文件": "{0} {0|link|links} in the whole library, archived files included",
  // scan.js
  "不是有效的文档记录": "Not a valid document record",
} satisfies Catalog
