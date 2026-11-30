## Marks: add a remark to an item

This library has the **Marks** plugin enabled. When an item has something the owner or a later agent should be reminded of, add a mark to it:

```sh
pneuma-base @{{授权的名字}} say {{name}} notes/plan.md "The figures in section 3 are not yet checked"
```

A mark is only a remark; it does not change the item. `pneuma-base @{{授权的名字}} {{name}} list --path notes/plan.md` lists the item's marks. To delete or resolve a mark, tell the owner.
