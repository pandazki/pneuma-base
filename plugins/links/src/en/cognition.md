## Link check: find broken links with check

This library has the **Link check** plugin enabled. The command below lists the relative links in Markdown and HTML files whose targets are missing. Each result gives the source file, the line and column, the link, and the library path it resolves to.

```sh
pneuma-base @{{授权的名字}} check
```

The plugin checks registered documents. Documents registered before it was enabled are checked once they are backfilled; until the backfill is complete, a line in `check` shows its progress. Results reflect the current content of the files. After adding the target file or correcting the reference, check again. When the file a link originally pointed to cannot be determined, tell the owner the source and the position.
