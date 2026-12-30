# The finished list is read once more

Decided 2026-12-30, from the search audit Dev2 asked for. The last step before a search answers ("Rerank", `rerank` in
`searchConfig.json`, `search/rerank.js`) reads the first 30 notes of the finished list beside the query with a
cross-encoder, in one call, and moves the ones it is surer of up. Across several workspaces the first 12 are
then the answer.

- **What it reads: the note's path, its title, its first 500 characters, then the matched snippet.** Until now a
  reranker read each workspace's first eight word hits by title and snippet alone. A snippet is the line that holds
  the question's words, so a log quoting them read as well as the note they are about. What a note is shows in where
  it lives and how it opens. The title goes before the opening: after it, the model read it last or not at all, and
  most of the gain went.
- **When it reads: once, at the end.** The earlier reranks scored one workspace's rows each, before the lists were
  merged, on notes that were mostly never shown. They are gone ("Rerank word hits", and "Rerank" before the merge).
- **It reads more notes than an answer shows** (`rerankTop` 30, `SPARE_NOTES` in `config/nodes.js`; at first it read
  the 12 shown). Searching eight workspaces at once, their first notes filled the list: a brand page second in its own
  workspace was in no list for "Tex brand guide", so nothing read it. The notes past the list are ones the merge ranked
  and the person may see. A note a search leaves out (a bot position's records) goes before the ranking, or it would
  climb on, push a note off and then be taken away. The rest leave with the step: an answer is as long as it was
  and never names them.
- **How much it counts: a note climbs one and a half places for each unit its log-odds are higher**
  (`byAnswer`). The size of the difference matters, not only the order: near-copies of a note score almost the same and
  keep the search's order. By order alone the hard set, which is made of near-copies, fell from 35 to 31 of 42.
- **A named workspace keeps its places.** A search that boosts a workspace put its notes where they are on purpose, so
  each side is reordered among its own places.
- **What it costs: one more call to the object of each workspace with a note among
  the 30, and one to the model** in place of one per
  workspace searched. With no model there is neither.
- **It never costs a search its answer.** With no model, a failure, or nothing within `rerankWait` (1,500 ms), the list
  goes on as it was, counted as `phase:search_rerank_skipped`. A bench run has no such wait: it asks many questions at
  once, so its scores would move with the load. It reads only notes the search already found for the person.
- **Where a note lives comes from the merge, never from its key** (`from`, `fuseStep`). A folder of the person's own can
  be named `@ops`; read as the workspace @ops, its key opened a note there they could not see, and the order said what it
  held. `canSee` is asked again before each opening is read.

Measured offline with this code, right note first (and in the first five):

| Questions | No reranker | Early reranks | Reread |
|---|---|---|---|
| Our own notes, 50 | 42 (47) | 43 (47) | 44 (48) |
| Written from note bodies with the paths hidden, 36 | 19 (31) | 20 (28) | 22 (33) |
| Hard set, 42 of its 44, on the word hits | 35 (41) | 35 (41) | 35 (41) |
| Enterprise RAG, 343, on the word hits | 229 (282) | not run | 250 (290) |

Reading 30 and counting one and a half places, against reading 12 and counting one: our own notes 45 (from 44), written
from bodies 22 (the same), Enterprise RAG 250 (the same), and all 44 of the hard set, over its seven workspaces with
both models, 38 (from 37). The hard set stood at 38 before this step was added, and its bar is 40: it is not met.

**What a simplification would cost.** Reading only the notes shown leaves out a note the merge crowded off the list.
Reading title and snippet alone took notes out of the first five (78 of 86 to 75).
Ordering by the model's rank instead of its score loses the hard set.

**Tests:** `apps/mcp/test/searchRerank.test.mjs`: what is read and from which workspace, near-equal scores, a named
workspace's places, a note crowded off the list, a folder named like a workspace, a failed and a slow model; `searchConfig.test.mjs` runs it last, after the merge.
