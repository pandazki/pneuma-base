# Pneuma Base library

This folder is the library of materials and artifacts that agents share with the owner, and the agents' own persistent space: materials found in searches, materials the owner provides, and generated work are added here, and searched for here later. Items in the library remain when the directory, session, or agent changes. The owner owns this library; agents are its main readers and writers.

## When to use

- The task produces a deliverable: materials, research, plans, documents, designs, and generated work such as websites, pages, and small tools.
- The owner asks to change earlier work, mentions "what we made before", "last time", or "in the library", or gives only one sentence without context.

Do not use it to change code in an existing code repository or to answer one-off questions.

## Commands

Use `pneuma-base @{{授权的名字}} <command> …`. `@{{授权的名字}}` is bound to this library and to the agent's identity, works from any directory, and needs no other arguments. It is an agreed identity, not a password. The grant name is recorded in the skill file.

| Action | Command |
| --- | --- |
| Search earlier materials and work | `pneuma-base @{{授权的名字}} find <keywords>` |
| View everything known about an item (not the content itself; read the file for the content) | `pneuma-base @{{授权的名字}} inspect <library path>` |
| Add an external file or a whole folder (for example, a website) | `pneuma-base @{{授权的名字}} put <external file or folder> --to <library path> --imported or --generated` |
| Add content directly | `… \| pneuma-base @{{授权的名字}} put - --to <library path> --imported or --generated` |
| Move within the library | `pneuma-base @{{授权的名字}} put <old library path> --to <new library path>` |
| Archive items no longer in use | `pneuma-base @{{授权的名字}} archive <library path>` |
| Library status | `pneuma-base @{{授权的名字}} check` |
| Any page the owner sees in the management UI | `pneuma-base @{{授权的名字}} show` lists the pages, `show <page ID>` opens one; read-only |

With `put`, state the origin: imported (`--imported`: web pages, documents, files the owner provides) or generated (`--generated`: work the agent generates). The agent chooses the library path: name files and arrange folders so they are easy to find later.

An added folder holds a `.pneuma-item` marker, and the whole folder counts as one item: search, inspect, move, and archive act on the whole folder, and files inside it are not added, moved, or archived on their own. To change it, copy the whole folder to a folder outside the library and change it there (the copied `.pneuma-item` need not be deleted), then `put` the whole folder; if the name is taken, follow the rule below. `.git` and `node_modules` are not added.

Archived items are not deleted; they are moved to `_archive/`. Searches leave out archived items by default; `find --include-archived` includes them. `unarchive <path>` unarchives an item. Archive abandoned work, unworkable plans, and outdated drafts, so they do not mix with items in use. Only the owner deletes an item for good (in the app, or by running `delete <path>`); an agent can neither run nor request it. When the owner asks for a deletion, say so, and the owner deletes it in the app.
