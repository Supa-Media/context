# An open app is sent the files that changed, not the whole list

2026-12-24 (SUPA-203), approved by the CTO and a second engineer.

**Why.** Every open app asks `POST /files/tree` for the workspace's whole file list whenever something changes. In a
busy workspace of about 15,000 files that was 18 to 30% of its object's computing, usually to learn of one saved note.

**Decision.** The object keeps, in memory only, a numbered list of the paths that changed and of the folders that
appeared or emptied (`apps/mcp/src/workspaceStore/treeChanges.js`). The first page of a whole list carries a marker,
and an ask with that marker is answered with only what changed since, or with "take the whole list". Flag
`mcp.tree-changes`; off means whole lists, for an app already holding a marker too.

**What records a change.** Each row reports itself where it is written (`rows.js` `originate`, `put`, `remove`): an
ordinary save sends no notice, so the notice alone would miss it. The object's own moves are recorded from the notice,
before any other watcher, with whether a file or a folder moved. A push's notice records nothing: its rows have
reported themselves, and the paths it names are the ones that were sent.

**When it is a whole list instead.** A restart; new rules, noticed or not; a whole copy of the rows; a folder that moved
or was trashed; another scope, names or audience than the marker's; a list trimmed past the marker; more than 1,000
visible changes; a recording that failed; a storage transaction that rolled back after something was recorded in it; and
any name the gateway's own check refuses. The app also takes a whole
list every hour.

**What the app holds.** A marker only once the whole list it came with has arrived, and never one from a list any page of
which said `unsure`. It goes back only to the gateway, never to the control plane, whose own cursor never goes to the
gateway. An ask that fails leaves the copy and the marker as they were and is made again a minute later, since a whole
list is what a busy object can least afford. A device moves its marker on only when every note it named has been
downloaded, or refused by the server: moved on sooner, an app closed mid-download shows an old note as current. The
folders an answer names are taken with its marker, never before: a folder that came and went since the same marker is
left out of the next answer. A copy walked under the other "online only" choice takes a whole list, and a run that met both choices leaves no marker. A note saved
here before any list named it takes the marker away, and so the next list is whole: what changed since would not say when
that note is lost. One saved while a whole list's notes were downloading, and still here at the end, keeps that list's
marker from being taken. So does an answer saved after another moved the marker it was asked from, unless both came to
the same one: the two may have been answered in the other order, and a note deleted between them would stay listed. A whole list taken while a marker stands is always read, never put down unread as the same list
(`docs/decisions/app-and-console/offline-lists-held.md`), since it is what brings the next marker. A browser tab keeps its marker in
memory, with the whole list it walked this session, and never applies changes to the names kept in `sessionStorage`.

**What may not leak.**

- A changed path is judged as a whole list judges it, in the object and again in the gateway, and a path that is gone is
  named only to a reader who could see it under the rules held now. The list starts again whenever the rules change, so
  a path is never judged by rules it was not recorded under: a private note that has left its old name would otherwise
  be named there once its private rule had left too.
- The marker is a random code. A counted one told a reader how many hidden files had been saved.
- When only hidden files changed, the answer is empty and the marker the same, as when nothing changed. The limit on one
  answer counts what the reader may see, for the same reason.
- A folder is named only as it appears or empties, never because something in it was saved or renamed.
- Only what the object took is recorded. An older push can name a private note's old path once its rule has left it, and
  a push that fails takes its rules back with it: either would name a note its reader may not see.

**What a simplification would cost.** Feeding the list from `onTreeChange` alone loses every ordinary save. Using each
row's saved time instead of a list never says that an old name is gone. Handing out a new marker each time, or naming a
folder for any change in it, says when hidden work is going on. `apps/mcp/test/treeChanges.test.mjs` holds each of
these, and compares four readers' copies with fresh whole lists after hundreds of random changes.
