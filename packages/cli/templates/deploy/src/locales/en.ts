// English. Keys are the text in the code, in the order it says them; npm run i18n keeps them in step.
import type { Catalog } from '@pneuma-base/sdk'

export default {
  // index.ts
  "发布": "Publish",
  "发布：由所有者决定": "Publishing: decided by the owner",
  "将条目发布到本地文件夹": "Publish items to a local folder",
  // target.ts
  "本地文件夹": "Local folder",
  "目录": "Folder",
  "发布目录不能位于资料库中：{0}": "The publish folder cannot be inside the library: {0}",
  "本地文件夹的配置缺少 to": "The local folder's configuration has no to",
  "{0} / {1} 个已发布，部署目标：{2}": "{0} of {1} published, deploy target: {2}",
  "{0}：{1}": "{0}: {1}",
} satisfies Catalog
