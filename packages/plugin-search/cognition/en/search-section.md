## Search: full-text and semantic search

This library has the **Search** plugin enabled. `find` also searches the full text of registered text files (files inside folder items included), ranks results by relevance, and shows a passage of context with each result; Chinese text is matched by word, and two-character words are found too. Once the owner configures embedding, a one-sentence description also works as a query and may match text that does not contain its words; such results are marked "semantic". The owner configures the embedding service and its secret on this machine; the agent does not handle them. When semantic search fails, `find` still returns the full-text results and states why; tell the owner when needed. For files over 1 MB, only the first 1 MB is searched; folder items with more than 5000 files are not searched. Items registered before the Search plugin was enabled become full-text searchable only after the backfill finishes; until then, the results of `find` include a line with the backfill progress and the command that continues it.

```sh
pneuma-base @{{授权的名字}} find refund process
pneuma-base @{{授权的名字}} search status   # whether embedding is configured
```
