// Japanese. Keys are the text in the code, in the order it says them; npm run i18n keeps them in step.
import type { Catalog } from '@pneuma-base/sdk'

export default {
  // index.ts
  "发布": "公開",
  "发布：由所有者决定": "公開：所有者が決定",
  "将条目发布到本地文件夹": "アイテムをローカルフォルダに公開する",
  // target.ts
  "本地文件夹": "ローカルフォルダ",
  "目录": "フォルダ",
  "发布目录不能位于资料库中：{0}": "公開先フォルダはライブラリ内に置けません：{0}",
  "本地文件夹的配置缺少 to": "ローカルフォルダの設定に to がありません",
  "{0} / {1} 个已发布，部署目标：{2}": "{1} 件中 {0} 件が公開中、デプロイ先：{2}",
  "{0}：{1}": "{0}：{1}",
} satisfies Catalog
