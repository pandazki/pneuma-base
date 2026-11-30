---
name: pneuma-base-{{授权的名字}}
description: Persistent library of materials and artifacts (Pneuma Base). Use it when the task produces or changes a deliverable, such as materials, research, plans, documents, designs, or generated work like websites, pages, and small tools. Before starting, search the library for earlier work; when done, add the work and its supporting materials to the library. Also search the library first when the owner asks to change earlier work, mentions "what we made before", "last time", or "in the library", or gives only one sentence without context (for example "connect the payments" or "change the time on the website"). Do not use it to change code in an existing code repository or to answer one-off questions.
---

# Pneuma Base

The owner has given the agent a library at `{{库的路径}}`. It is the agent's own library of materials and artifacts, and it persists across directories, sessions, and agents.

**Read `{{库的路径}}/PNEUMA-BASE.md` first.** Its rules are authoritative.

On this machine, the `pneuma-base` command is `{{命令}}`, which may not be on PATH. Wherever `pneuma-base` appears in the library's description or in command output, run it by this full path.

Three steps. Run them from any directory; there is no need to `cd` into the library first or to store the path in a variable:

```sh
{{命令}} @{{授权的名字}} start "<task description>"   # returns changes in the library and related existing items
{{命令}} @{{授权的名字}} find <keywords>              # search further; inspect <library path> shows the origin
{{命令}} @{{授权的名字}} put <external file or folder> --to <library path> --generated --from <basis library path…>
```

Do not overwrite or delete existing items in the library; archive items no longer in use with `archive`. Do not add secrets or credentials to the library.

When creating or revising an item, include the originating tool’s exact work ID if available. For example, add `--origin-ref '{"namespace":"drawing/job","id":"actual-work-id"}'` to `put --generated`. Omit the flag when the ID is unknown. Read provenance with `inspect <library-path> --json`. To look up a recorded version, pass its `pv-` creation ID to `inspect`.
