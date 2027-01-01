# Search by meaning

<a id="search-by-meaning-is-on-for-every-workspace-free-and-premium-and-an-owner-can-turn-it-off"></a>

## The owner's switch (2027-01-01)

Members can read `meaningSearch.status`. Only an owner can change the setting with
`meaningSearch.set`. The gateway checks the same `meaningIndexes` row before asking the
[workspace's meaning index](./object-meaning-index.md) for matches. A missing row means off.

- Turning the switch on records `enabled: true` and `status: "ready"` and clears the opt-out.
- Turning it off immediately records `enabled: false`, `optedOut: true` and `status: "off"`,
  even if the workspace had no row. The object may retain fingerprints until its next layout change.
- Disconnecting storage or moving to another bucket or prefix preserves an explicit opt-out
  and otherwise removes the row. Repairing credentials for the same location leaves it alone.
- Deleting the workspace removes the row in all cases.

`apps/convex/__tests__/meaningSwitch.test.ts` and `convexRemoval/oldSearch.test.ts` cover
these decisions. The old per-workspace Vectorize indexes have been deleted.

<a id="notes-reach-the-index-two-ways-and-a-map-in-the-bucket-says-which-are-in"></a>

## How a note becomes searchable (2027-01-01)

The workspace object records changed notes in a log. A background build embeds changed
passages and updates the path and tier of unchanged text without asking the model again.
The log entry stays until the object commits the update, so a failed build can retry.

`apps/mcp/src/search/meaning/project.js` splits a note into at most 48 passages of about
1,500 characters each. The cap was raised from twelve after a meeting transcript lost
matches beyond its first half hour. The best matching passage determines the note's score.

The gateway checks each hit against the reader's current access before returning it.
An indexed tier alone cannot protect a note whose owner has since made it private.

## Combining meaning and word matches

**A word hit that held only some of the words ranks below every meaning
match.** When no note holds every word typed, word search retries with any of
them (`toRelaxedMatchExpression`) and marks those hits `loose`. For a question
in plain words ("who left the team") that retry matches "the" and "team", and
fused evenly it buried the note the question was about (the owner,
2026-10-10). `mergeHits` puts loose hits after every meaning match unless
meaning found them too, and such a search reads up to six meaning-only notes
for snippets instead of three. Hits that held every word still fuse evenly.
`meaningServe.test.mjs` ("a loose word hit comes after every meaning match…")
fails if this is reversed.

Across workspaces (`fuseEverywhere`, `apps/mcp/src/tools/search.js`) a loose
hit's words count only while no workspace found a note holding every word;
otherwise it places by its meaning alone. Each workspace retries loosely on
its own, so one workspace's any-word hits are not comparable with another's
real matches: on 2026-11-03 the person's own note holding all of "speed
benchmark test note" placed tenth, under other workspaces' index pages that
held one word. `searchEverywhere.test.mjs` ("a note holding every word
outranks another workspace's loose hit…") fails if this is reversed.

Three more rules, decided on the same production evidence (2026-11-03). An
archived note, or a log (the Inbox's communication folders, Tex's log folders)
scales its fused score by 0.5 (`search/priors.js`), so a live note with the same
evidence places above it; the log still shows when nothing else matches
("2027 plan objectives owners"). Meaning-only extras are one budget for the
whole answer, not one per workspace: three, at the 0.5 floor, once any word hit
is strict; six, at the old floor, otherwise. A strict word hit with no meaning
score takes the median meaning rank, not nothing, because the index builds
behind searches and a fresh note has no fingerprint yet. That rule cannot tell
"not indexed" from "not among the matches", so it also lifts unrelated word
hits; a precise "is this note in the index" signal is the follow-up. Search
probes (`search-probes/`) are never meaning matches. Each is pinned by
`searchEverywhere.test.mjs`, `searchPriors.test.mjs` and `meaningServe.test.mjs`.

## What happens when meaning is unavailable (2027-01-01)

Word results remain available when the model fails or the object has not finished its
first build. The gateway fetches snippets for visible meaning-only matches from the
workspace object. It never sends a query to the retired index.
