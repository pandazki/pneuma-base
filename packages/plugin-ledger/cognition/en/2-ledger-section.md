## Provenance: each item's origin, basis, and actors

This library has the **Provenance** plugin enabled. It records, for each item, which session and which agent added it, in which directory, for which task, and which items it is based on. Each piece of work takes three steps.

**1. Start: describe the current task.**

```sh
pneuma-base @{{授权的名字}} start "Choose a payment service for the ebook shop"
```

The library records this task description and returns two parts: what other actors have done since the last session; existing items in the library that may relate to this task. When related items exist, use them directly instead of making them again. Changes unrelated to the current task need not be passed on to the owner. When the task changes, run `start` again.

**2. Search and inspect.**

```sh
pneuma-base @{{授权的名字}} find payment
pneuma-base @{{授权的名字}} inspect payments/comparison.md
```

`find` also matches paths, notes, task descriptions, and original sources literally; search once in English and once in each other language the items may be written in. `inspect` returns an item's actor, time, working directory, task, the items it is based on, the items that cite it, and the owner's decisions.

**3. Add, and state the basis.**

```sh
# Imported: the caller supplies the content; the library does not fetch it. The time added is recorded automatically.
curl -s https://stripe.com/pricing | pneuma-base @{{授权的名字}} put - \
  --to payments/sources/stripe-pricing.html --imported --source https://stripe.com/pricing

# Generated: list only the items the conclusion actually rests on, not everything read. Use --from for items in the library, and --from-external with one sentence for an external basis.
pneuma-base @{{授权的名字}} put ./comparison.md --to payments/comparison.md --generated \
  --from payments/sources/stripe-pricing.html payments/sources/paddle-pricing.html \
  --from-external "The owner said in the conversation that most customers are in Europe"
```

When adding, `--note "<text>"` can state what this addition changed.

For files the owner provides, use `--imported --by owner`. When the owner makes a decision, add a decision:

```sh
pneuma-base @{{授权的名字}} say decision "The owner chose Paddle because it handles European taxes on the seller's behalf"
```

When an item's content is replaced, the old content is kept as a **copy**. Only the owner can restore copies; the agent need not handle them.

`check` also lists: items whose basis has changed and that may be out of date; items missing an origin; unregistered files; files with external changes. Do not act on these automatically; tell the owner when they relate to the current task. To record them afterwards, use these commands:

| Usage | Effect |
| --- | --- |
| `say note "<text>"` or `say note <library path> "<note>"` | Add a note to this session or to an item |
| `say basis <library path> --from <library path…>` | Add a basis: which items the item is based on |
| `put <library path> --imported …` or `--generated …` | Add the origin of an unregistered file; also use it to correct an origin marked "auto-registered" that is wrong |
| `say revised <library path>` (add `--by owner` when the owner says they made the change) | Confirm a change: the file was changed directly, and this confirms the change; also use it to confirm that a change marked "auto-registered" was made by the agent |
