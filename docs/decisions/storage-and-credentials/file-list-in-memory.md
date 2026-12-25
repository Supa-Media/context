# The file list is kept in the object's memory (2026-12-24)

SUPA-203. After [one level for one-level questions](./one-level-listings.md), the listings that do need every file were
still the busiest object's largest load: each read about 15,000 rows from SQLite and judged each one again. Every such
request also held its own copy of the list, about 5 MB, and on the morning of 2026-12-24 enough of them at once ran the
object out of its 128 MB. The owner agreed to remember the list instead of rebuilding it (Seyi, 2026-12-24).

**Decision.** A workspace object keeps one copy of its live file rows, in path order, and every listing takes
references to it (`workspaceStore/heldFiles.js`, answering `rows.filesUnder`). Whether a reader may see a path is
remembered too (`workspaceStore/rememberedSees.js`, answering `judgeFor`'s `sees`). On a made-up tree of 15,250 files a
team reader's whole listing went from about 108 ms to 4, and the one copy is about 6.6 MB however many ask.

- **SQLite notes what changed.** Triggers on `ws_rows` write each changed row's id to `ws_file_changes`, and each ask
  reads the notes since the last before it answers, inside a transaction too. No writer has anything to call.
- **Each note carries a random mark.** SQLite gives a rolled-back note's number out again, so a number alone would hide
  a rollback. Where the last note taken is missing or has another mark, the rows are read again.
- **An answer about a reader is kept under everything it was worked out from**: the parsed rules object (a new one
  whenever the stored text differs, which every call checks), the reader's scope and names (worked out on every call),
  and the path. Nothing is dropped by a message that could be missed.
- **Memory is bounded**: 40,000 files (a larger tree is read from the rows, as before), 8 readers for each set of rules,
  50,000 paths for each reader, and 1,000 notes of changes.

**Each read of the whole list is logged** (`held_files_read`, 2026-12-25), to set against the object's short stalls
(SUPA-203): why (`first`, which includes a restart; `rolled_back`; `behind` the notes kept; `many_changed`;
`after_failure`; `too_big`, then `fits_again`) and how many files. No path or id, and no time taken: the object's clock stands still while
it computes. A tree over the limit is said once by each object instance, not on every listing.

**What does not change.** Nothing stored about a note, no answer, and no rule. The gateway still judges every name
again. The list is only a copy: a restart, a failure or a tree over the limit reads the rows.

**What a simplification would cost.** Telling the list about writes from the code that makes them misses the next
writer. Dropping the mark lists a move that never happened. Keeping a reader's answers without the rules, the scope or
the names shows a note to someone it was taken from. `apps/mcp/test/heldFiles.test.mjs` holds the list equal to the
rows through random writes by every kind of writer and through rollbacks, and a reader's listing equal to the rules as
they are now, after a rule, a path, a group, a role or a membership changes (each confirmed by sabotage).
