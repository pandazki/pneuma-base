## Links: items whose content stays where it is

This library has the **Links** plugin enabled. When the owner wants to keep a web page, or bring in a folder on this machine that is already well organized, add a link instead of copying: a web page is not mirrored, and a folder is not copied in. A link is an item whose name ends in `.link`. The library looks at the target once and records the target, its title and its state in the link's `link.json`. After reading the target, write a summary into the link (`summary.md`) and add a few key snapshots as needed (`snapshots/`), such as a screenshot of the first screen, an excerpt of the text, or a few representative files of the folder.

```sh
pneuma-base @{{授权的名字}} say link saved/some-article https://example.com/article   # added as saved/some-article.link
pneuma-base @{{授权的名字}} say link media/photos ~/Pictures/organized-photos
pneuma-base @{{授权的名字}} say summary saved/some-article.link - < summary.md      # or write it in quotes
pneuma-base @{{授权的名字}} say snapshot saved/some-article.link ./first-screen.png
pneuma-base @{{授权的名字}} say link saved/some-article.link                         # look at the target again
pneuma-base @{{授权的名字}} inspect saved/some-article.link
```

- When the target changed since the last look, the record is updated, and `inspect` shows the summary written before as possibly out of date. Read the target and write the summary again.
- The files in a link change only through `say summary` and `say snapshot`. The content they replace is kept as a history copy. `page/` holds the preview picture and icon the web page gives for itself; the plugin writes them each time it looks at the page.
- A folder link's content is read where it is, for example with `ls` and `cat` on the target path.
- `pneuma-base @{{授权的名字}} link check [<folder>]` checks the target of every link in a folder (the whole library by default) and lists the ones that changed and the ones that cannot be reached.
- Other plugins can offer their own look at a target, such as one site's API. Adding a link picks the first look that takes the target, or name one with `--look <plugin>.<name>`.
