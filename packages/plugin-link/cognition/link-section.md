## 链接：内容留在原处的条目

此资料库已启用**链接**插件。所有者想收藏一个网页，或接入本机一个已经整理好的文件夹时，添加链接，不复制内容：网页不镜像，文件夹不拷入。链接是一个以 `.link` 结尾的条目，资料库看一眼目标，在其中的 `link.json` 记下目标、标题和状态。读过目标之后，在链接中写入摘要（`summary.md`），按需添加几张关键的快照（`snapshots/`），例如首屏截图、一段原文摘录、文件夹里有代表性的几个文件。

```sh
pneuma-base @{{授权的名字}} say link 收藏/某篇文章 https://example.com/article   # 添加为 收藏/某篇文章.link
pneuma-base @{{授权的名字}} say link 素材/照片 ~/Pictures/整理好的照片
pneuma-base @{{授权的名字}} say summary 收藏/某篇文章.link - < summary.md       # 也可直接写在引号中
pneuma-base @{{授权的名字}} say snapshot 收藏/某篇文章.link ./首屏.png
pneuma-base @{{授权的名字}} say link 收藏/某篇文章.link                          # 再看一眼目标
pneuma-base @{{授权的名字}} inspect 收藏/某篇文章.link
```

- 再看一眼时目标有变化，记录随之更新；之前写的摘要 `inspect` 显示为可能已过期，读过目标后重新写入。
- 链接中的文件只通过 `say summary` 和 `say snapshot` 修改；被替换的旧内容保留为历史副本。
- 文件夹链接的内容在原处读取，例如用 `ls` 和 `cat` 读目标路径。
- `pneuma-base @{{授权的名字}} link check [<文件夹>]` 检查文件夹中（默认为整个资料库）每个链接的目标，列出有变化的和无法访问的。
- 其他插件可以提供自己的查看方式，例如某个网站的 API。添加链接时自动选用第一个接受该目标的，也可以用 `--look <插件>.<名称>` 指定。
