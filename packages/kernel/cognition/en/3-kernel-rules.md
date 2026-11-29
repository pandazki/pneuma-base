## What to add and what not to add

Add: work delivered to the owner; the original text or excerpts of materials that support a conclusion; decisions the owner has stated explicitly.

Do not add:

- Secrets, credentials, `.env`, and personal private information the owner has not asked to keep.
- Project code already in a code repository. Add a document to the library instead: the repository's location, the commit, and how to use it.
- Temporary drafts and one-off scripts, unless they will be used again.

Every agent with a grant can view the items in this library. Short facts about the owner personally belong in the agent's own memory; materials, work, and decisions belong in the library.

## Rules

- **Do not overwrite or delete existing items in the library directly; archive items no longer in use.** Write new content outside the library, then `put` it. Do not use the agent's own file-writing tools to write, change, or delete files in the library.
- {{同名时怎么办}}
- Do not change anything in `.pneuma-base/`. Configuration, plugins, grants, and cleanup are the owner's responsibility.
- When there is no `pneuma-base` command: add files to the library directly; nothing else is needed.

When a management action by the owner is needed, use `ask` with the reason and the command, for example `pneuma-base @{{授权的名字}} ask "Codex also needs to use this library" grant create codex --agent codex`. Once the owner approves, the command runs as written, and the result appears in the requests section of the next `check`.
