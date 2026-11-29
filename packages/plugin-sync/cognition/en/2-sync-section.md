## Sync: keep another location consistent

This library has the **Sync** plugin enabled. It syncs both ways with the sync target the owner set, once per run of `sync now`; it does not run in the background. What it syncs: items added with `put` or registered, and the library's records; unregistered files are not synced. It only copies whole files and never merges content:

- Both sides changed the same file: the local file stays where it is, and the other side's file is placed beside it, named `<name>.conflict-<machine>-<time><extension>`; `check` lists it. Compare the two, write the content needed back into the original file, then archive the conflict copy.
- An item the other side deleted or replaced is kept in `_archive/` if no copy exists elsewhere. The exception is an item the owner deleted with a destructive command: it is deleted on both sides.

```sh
pneuma-base @{{授权的名字}} sync status   # target, last sync, number pending, conflict copies
pneuma-base @{{授权的名字}} sync now
```
