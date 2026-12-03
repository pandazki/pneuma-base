## Versions: keep every version

This library has the **Versions** plugin enabled. For work that will be revised repeatedly and whose old versions may be looked at later (a website, a plan), enable versioning after adding it to the library: from then on, each addition of different content adds a version, and identical content adds none; when the content is changed externally, `check` records the changed content as a version and reports it. The agent can list and restore versions; exporting a version outside the library is the owner's, and the agent can request it with `ask`. Only items with versioning enabled keep old versions.

```sh
pneuma-base @{{授权的名字}} say versioned sites/shop "First version"
pneuma-base @{{授权的名字}} put ./shop --to sites/shop --generated --note "Change the color scheme"   # version 2; the --note text also becomes this version's description
pneuma-base @{{授权的名字}} say version sites/shop "Change the color scheme"   # or add a description to the current version afterwards
pneuma-base @{{授权的名字}} version list sites/shop
pneuma-base @{{授权的名字}} version restore sites/shop --version 1   # the restored content is recorded as a new version; the current content is not lost
```
