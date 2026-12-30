# A language model can pick the leader, and it is off

Decided 2026-12-30, from the search work Dev2 asked for. After "Rerank" has reread the finished list
([reread](./reread.md)), a language model can read its first `judgeTop` notes side by side and name the one that leads
(`search/topPick.js`, `config/rerankStep.js`). `judgeModel` turns it on: 0 none, 1 GLM 4.7 Flash on Workers AI, 2 Claude
Haiku. **It is 0 on main: nobody's search asks a language model** until the owner turns it on, because it costs money and
time on every search. A Tex developer can try it on their own search from a Lab draft, which says what the model read
and cost (`picked`).

- **Why another model.** The reranker scores one note at a time. The misses left are near-copies (a page, and a log that
  quotes it), where the question is which of two notes is the one meant. That needs both in view.
- **It only names a note already on the list.** The answer is a number. Any other answer, a failure or no model leaves the
  list as it was, so a note's own words can at most put a found note first. The search and the notes are fenced as data.
- **It reads what the reread read**: path, opening and snippet of notes the person may see, after `canSee`.
- **No new provider.** Workers AI already reads notes for search by meaning and the reranker, and Claude Haiku already
  reads them for meeting summaries, through the same client, which keeps no log copy.
- **It never costs a search its answer.** Past `judgeWait` ms the reread list goes on, counted as
  `phase:search_top_pick_skipped`; a pick that ran is `phase:search_top_pick`. A bench waits.
- **A named workspace keeps its places**, as in the reread.

Measured offline with this code on the hard set (44 questions, seven workspaces), right note first: 38 without it, 40 with
GLM reading 8 notes, 41 reading 12. The bar is 40.

**Before it is turned on for people:**

- **Claude Haiku needs a choice about consent.** A meeting is summarized by Haiku only with the person's yes
  ([transcription consent](../meetings/transcription-consent.md)). A pick would send it a meeting note's opening without
  asking. GLM is on Workers AI, where search by meaning and the reranker already read every note.
- **GLM's cost shows as Tex's.** The console files Workers AI spend by model (`workersAiBucket`), and GLM is counted as
  Tex's Front door.
- **The recorded bench cannot run Haiku**: it holds no model gateway, so the pick is skipped there and scores as if off.

**What a simplification would cost.** Letting it answer with a path, or a new order, lets a wrong answer drop a note.
Turning it on without the setting takes the choice of cost and wait from the owner.

**Tests:** `apps/mcp/test/topPick.test.mjs`: main asks no language model, wrong answers, a failed and a slow model, a held
note, a note that just missed the list, the fence, no second request once the search has answered.
