# Storage and credentials — an object-home workspace's access rules are judged from its object

### The gateway reads an object-home workspace's privacy rules from the object, not from Convex (2026-12-22)

*Status: accepted. Proposed by Workhorse under SUPA-93 (off-convex, P0 on the owner's word of 2026-12-18: "moving off
convex is a huge priority"). Decided by the owner on 2026-12-22, 9:54 AM ET, asked in chat whether Context can check
who is allowed to see a note from its own storage instead of asking Convex every time, with the privacy rules
unchanged and staff first: "YES PLEASE". If any step changes the privacy rules themselves, stop and ask the owner.*
It follows [object-row-writes](./object-row-writes.md) (the object is the writer of record for
access rules) and [convex-auth-only](./convex-auth-only.md).

**Today.** `/gateway/binding` (`apps/convex/functions/lib/gatewayRoutes/credentials.ts`) runs
`nodesPrivacy.authority` on every binding open, and the gateway judges privacy with the result
(`apps/mcp/src/sessionStore.js`, `store/privacyAuthority.js`), even when the workspace's `home` is `object`. That
query reads Convex's `nodes`/`nodeAccess` copy. It is one of the largest database I/O lines in the Dec 11 bill, and
it is the reader that goes stale once `files.tree-copy-stopped` stops the copy: a tier or grant change made in the
object would never reach the judge.

**Since 2026-12-31** the copy is gone for every workspace on its object, and both flags named below with it
([object-row-writes](./object-row-writes.md), "Convex keeps no copy"): the object's rules are the only ones, a
gateway holding none gets none, and the rollbacks and parity runs described here no longer exist.

**Decision.**
1. For `home: object`, the workspace object renders the reader's rules (the same `{etag, folders, notes,
   accessVersion, readOnly?}` shape, per audience: member, guest, Tex chat names, Tex setup) from its own access
   rows. The gateway asks the object, with the request's own grant, and `/gateway/binding` stops sending `privacy`
   for those workspaces. Workspaces on `bucket` or `dual` are unchanged.
2. **The rules do not change.** The fold-only-narrows rule, the guest audience, the chat-folder rules and `readOnly`
   are the existing engine (`store/privacyAuthority.js`, `privacy/engine.js`) fed by a different source. No tier is
   widened by moving the source.
3. **Fail closed.** If the object cannot render the rules, the gateway treats everything as private, as it does today
   when Convex cannot (credentials.ts, "Eighth"). It never falls back to Convex's copy once the copy has stopped
   (`copyStale`, `lib/nodes/treeCopyStop.ts`, #1027); before the stop, the Convex answer may be used as the fallback.
4. **Parity before cutover.** The object's rendered rules are compared with `nodesPrivacy.authority` for every
   object-home workspace (the existing `workspaceObjectAccessParity` check) with zero diffs before the gateway
   switches, behind a flag that defaults off (staff first, then everyone after a clean week).
5. Grant resolution for outsiders (`lib/grants/outsider.ts`) follows as its own entry and PR.

**Rollback.** Turn the flag off; the binding route sends `privacy` from Convex again, and the copy is still written
until `files.tree-copy-stopped` is on.

**What a "simplification" would cost.** Leaving the read in Convex keeps one of the largest Convex I/O lines and makes
the mirror stop unsafe. Moving it without the parity check and fail-closed rule risks serving a stale or empty rule
set as open.

**Test that fails if reversed (to be added with the code).** A `home: object` binding open reads no
`nodesPrivacy.authority`; an object that cannot answer yields all-private; a stranger and a guest get the same
decisions as before on a parity fixture.

**Built (SUPA-93, 2026-12-23).** The object already served each reader's rules on every binding it opened itself
(`apps/mcp/src/store/objectBinding.js`, `ws.open`); Convex rendered them only on a miss (no usable kept binding) and on
the refresh behind a stale-served open, whose rules were discarded. Both now send `privacyFromObject: true` when the
object answered this reader's rules, and `/gateway/binding` answers `privacyFrom: "object"` with no `privacy` where the
workspace is on its object and `files.privacy-from-object` is on for every member (staff first, `everyone` for all).
A miss before the reader's rules (not a member, behind, no rules held) asks as before, and an answer naming the object
to a request that held none builds a store with no rules: closed. Once `files.tree-copy-stopped` has stopped the copy (`copyStale`), a gateway holding the object's rules is told to judge by them whatever this flag says, and one holding none gets no rules (#1344): closed. Parity before the staff switch: the production dry run
on 2026-12-23 compared 98 object-home workspaces, 98 equal, 0 differing, 0 failed. Tests:
`apps/mcp/test/privacyFromObject.test.mjs`, `apps/convex/__tests__/bindingPrivacyStopped.test.ts`.

### An outsider's grants in an object-home workspace are resolved from the object, not from Convex (2026-12-24)

*Status: proposed by Workhorse under SUPA-93 step 2 (point 5 above). It applies the owner's 2026-12-22 decision above
(who may see a note is checked from the workspace's own storage, the privacy rules unchanged, staff first) to the one
reader it left for its own entry. It changes where the rows come from, never what they allow; if building it shows a
rule has to change, it stops and asks the owner.*

**Today.** Everything an outsider (an account that is not a member, named on a row by account or confirmed address)
reaches is decided in `apps/convex/functions/lib/grants/outsider.ts` from Convex's copy: `guestViewOf` reads the
workspace's `nodeAccess` rows (`accessRowsOf`), derives the caller's names (`accessNamesFor`), drops names held only
through grants written by someone the caller blocked (`blockedGrantNames`, which needs each grant's `grantedBy`), and
renders the guest rules (`renderAccess(rows, "guest")`). `authorizeGrant` and `visibleGrantedPaths` then judge one
node or one listing; `liveNodeFor` finds the node in Convex `nodes`; `outsiderGrantsFor` finds candidates through the
global `nodeAccess` indexes `by_grantee_user` and `by_grantee_email`. Callers: `lib/shares/grantedRead.ts`,
`lib/shares/grantedInbox.ts`, `shares.ts`, `noteLinks.ts`, `lib/textGroupReach.ts`, `lib/reports/target.ts`. Once
`files.tree-copy-stopped` stops the copy, every one of these reads a stale row: a grant removed in the object stays
open, and one added there is missing.

**Decision.**
1. **The rows come from the workspace object.** For `home: object`, the object answers a caller's guest view from the
   access set it already holds (`apps/mcp/src/workspaceStore/accessRows.js`, the same `renderAccess` as
   `readerRules.ts`): given the caller's account id and confirmed addresses, the names they hold there, the guest
   rules and overrides, and the access version. A node is found by note id or path in the object's own tree rows, and
   is live only as the object holds it. Convex's `guestViewOf` keeps the same shape and refusals, fed by that answer.
2. **Candidates come from what workspace objects tell the reader.** *Replaced 2026-12-24 (engineering design by
   Torvalds, CTO, SUPA-93); not built. The first version read the person object's `sharedToMe`. That table is Convex's
   own copy, so it misses every grant made in a workspace object, and once the copy stops nobody learns of one.*
   The candidates are the entries described in "A workspace object tells people about their grants itself" below:
   the caller's own, plus those of each address they have confirmed now. Each is kept only if its workspace object's
   answer (`ws.grants.view`) still names the caller on that very row and the path opens to them, as today. The global indexes are read only for workspaces not on
   their object.
3. **The block rule moves with the rows.** The object's held grantees carry `{kind, id, role}` and no granter, so it
   cannot yet drop a blocked person's grants. The access push adds `grantedBy` to each grantee (the field
   `nodeAccess` already has), and the object's answer leaves out names held only through grants a blocked account
   wrote, given the caller's blocked list. Until a workspace's held set carries `grantedBy`, its outsiders are
   resolved from Convex as today (before the stop), or refused (after it).
   *Landed (2026-12-24):* each `user` and `email` grantee in the pushed set carries `grantedBy` when its grant has
   one, and the set says `granters: true` only when its rows came from the scan or from a snapshot rebuilt since
   (`nodeAccessState.snapshotGranters`); an older snapshot sends `granters: false` until its next rebuild. The object
   keeps each writer through its own writes (a grant kept as it was keeps its writer; one added or given another role
   names the actor, as `setAccess` does) and never sends a writer on to the mirror or the share list. Tests:
   `apps/convex/__tests__/accessSetGranters.test.ts`, `apps/mcp/test/accessWrite.test.mjs`.
   *Landed (2026-12-24, second PR):* the object's grant view (`ws.grants.view`, `workspaceStore/grantView.js`) takes
   the caller's blocked accounts and leaves out a row's view and edit names when every grant naming the caller on it
   was written by one of them (a grant with no writer is kept), as `blockedGrantNames` does. The control plane's
   reader answer (`grantReader.readerOf`) names who the caller blocked, so a reader with blocks is judged by the
   object instead of sent back to Convex; a held set without `granters` is not served to such a reader, and the
   gateway asks Convex as before. The gateway routes that first asked this way (`/files/granted-read`, `/files/granted-list`,
   behind `shares.granted-in-objects`) had no caller and were removed with their flag (SUPA-369), and then so was
   `/gateway/grant-reader`, the Convex route they asked (SUPA-93); the granted read through Convex asks the object now.
   Tests:
   `apps/mcp/test/grantView.test.mjs`, `apps/convex/__tests__/grantReader.test.ts`.
4. **The rules do not change.** Guests never see `team`; a listed row opens only through its token; an edit grant
   adds the edit name; the reviewer account reaches nothing; a member never takes this path. Same engine, different
   source.
5. **Fail closed.** An object that cannot answer, is behind, or holds no access set gives the outsider nothing. After
   the stop (`copyStale`) it never falls back to Convex.
6. **Parity before the switch, staff first.** A read-only dry run compares, for every outsider grant in object-home
   workspaces, Convex's guest view (names after the block rule, guest rules) with the object's, counts only, to zero
   differences; then a flag that defaults off (`shares.grants-from-object`) turns it on for staff, then everyone
   after a clean week.
   *Dry run added (2026-12-24):* `workspaceObjectAccessParity.dryRun` with `grants: true` (workflow input `grants`,
   `lib/grants/grantsParity.ts`) asks, for every `user` and `email` grantee in each object-home workspace's access set
   and every row naming them, Convex's `authorizeGrant` and the object's `ws.grants.view` for the same person, and
   counts each pair `equal`, `skipped` (the object declines) or a difference by kind (`convex-only`, `object-only`,
   `path`, `kind`, `names`, `edit`). The person's facts come from `grantReader.readerOf` named by grantee, which no
   gateway route can do. Counts only. *Removed 2026-12-31, with the copy it compared.*
   *Reader switch added (2026-12-24), launched 2026-12-26:* for an object-home workspace, `shares.readGrantedNote`, `writeGrantedNote` and
   `listGrantedFolder` take the grant from the object's `ws.grants.view` (`lib/grants/fromObject.ts` `resolveGrant`;
   the reader's addresses, blocks and reviewer status from `grantReader.readerOf`), and a listed folder's
   children from its `list` answer. `served: false` asks Convex as before; once the copy has stopped (`copyStale`) the
   object judges alone, and `served: false` refuses. An unreachable object fails the read; it never
   answers from the copy. The Shared with me list (`outsiderGrantsFor`) and the other `guestViewOf` callers are the
   next slices.
   *Candidate reader added, not yet used (2026-12-24):* `grantCandidatesFromPerson` (`lib/shares/grantCandidates.ts`) pages the
   caller's person object's `sharedToMe` (`person.shared.list`) and names its `via: "grant"` note rows as candidates. It is a library
   function, not a new Convex function (the scope check allows none outside sign-in); the next slice calls it from the existing
   `sharedTitles.now` action behind `shares.grants-from-object` and feeds it into `outsiderGrantsFor`. An unreachable object throws.
   Tests: `apps/convex/__tests__/grants/grantCandidates.test.ts`.

   *Launched for everyone (2026-12-26, SUPA-483):* the switch is gone. Every object-home workspace's grants are judged
   by its object; `served: false` still asks Convex while the copy is kept.

**Rollback.** Revert the launch: `guestViewOf` reads Convex's rows again, which stay written until
`files.tree-copy-stopped` is on.

**What a "simplification" would cost.** Reading the object's rows without the granter would reopen grants from
people the caller blocked. Keeping the global indexes would leave `files.tree-copy-stopped` unable to turn on, since
those indexes only exist on the copy.

**Test that fails if reversed (to be added with the code).** An object-home grant read touches no
`nodeAccess` or `nodes` row; a grant removed in the object refuses; a grant written by a blocked account opens
nothing; an object that cannot answer opens nothing; on a parity fixture a guest gets the same decisions as before.

### A workspace object tells people about their grants itself (2026-12-24)

*Status: design approved by Torvalds (CTO) on 2026-12-24; the second engineering approval is Bug Basher's, on the pull
request that adds this entry, and both approve its final commit. Not built. SUPA-93 step 2. It replaces decision 2 of
the entry above and applies the owner's 2026-12-22 decision: the source moves, the privacy rules do not. If building it
shows a rule has to change, it stops and asks.*

**Today.** Shared with me finds a person's grants through Convex's `nodeAccess` indexes. The person object's `sharedToMe`
cannot replace them:
- A grant made in a workspace object reaches Convex through the mirror (`objectAccessMirror.ts`,
  `internalMutationMirrored`), and `flushAccessWrites` (`lib/accessHandOff/flush.ts`) sends nothing on for a mirrored
  write. The person's object never hears of it. Once `files.tree-copy-stopped` is on, Convex refuses the mirrored
  grant too, so neither side knows of it.
- A grant to an address updates only `reach`, never `sharedToMe`, even when Convex writes it.
- Convex replaces the whole `sharedToMe` table on a push. A grant written there directly would be deleted and its
  resend refused as older, and a share and a grant on one note have the same key, so removing the grant would remove
  the share.

On 2026-12-24 a production comparison found `sharedToMe` different in 7 of 182 access copies (counts only, so the cause
of those 7 is not shown).

**Decision.**
1. **Its own table.** The person's object gets a table for grants that only workspace objects write. Convex never
   writes it, and a push of `sharedToMe` or `reach` leaves it alone.
2. **A stored outbox.** The workspace object records what it owes in the same transaction as the grant change, so a
   write that rolls back sends nothing and a restart loses nothing. It is sent as its own job on the one alarm
   ([one-alarm-scheduler](./one-alarm-scheduler.md)).
   - It holds one entry per recipient and row: the row's current state for that recipient.
   - A failed send stays and backs off for that recipient alone, so one that keeps failing never holds up the others.
   - A success clears only the exact entry that was sent. One that replaced it during the send stays owed.
   - It is not `ws_reach_outbox`: that keeps one entry per person and workspace, so a grant would replace a waiting
     membership change.
3. **Every change to the held access set feeds it:** `ws.write.access`, `ws.write.dropGrantee`, an access push from
   Convex that is kept, and a row erased for good. The `user` and `email` grantees are compared as they stood before
   the transaction and as it leaves them, after every later step in it. A push is changed again after
   `accessRows.js` `put` (#1640), so a comparison around `put` alone would miss that.
4. **Order is the access version, then a counter.** One version can hold two different sets (`put` accepts a second
   one at the version it holds), so the version alone cannot order an add and a remove. The object raises a stored
   counter for each change it owes, and an entry carries both numbers. The recipient ignores an entry that is not
   newer. A removal leaves a marker with its numbers, so a late add cannot bring a grant back.
   *A restored or rebuilt object* may hold lower numbers than its recipients do, and they would ignore it. It sends
   nothing until it has a new access version above every one it could have sent, and then sends its whole current state,
   with an empty set for each member who now holds no names (point 8).
5. **Keyed by workspace, kind and token, never by path.** The token is the one `ws_access` uses: the note id, or a
   folder's row id when it has no note id. A rename or a move inside the workspace therefore sends nothing, and the
   list takes the path and title from the workspace object. `ws.grants.view` finds a row by note id or path today, so
   it must also accept a folder's token. A note moved to another workspace is a removal in the first, and a new entry
   only if the second grants it.
6. **An address has a small lookup object of its own,** as an old share link has (`shareIndex.js`), named by a keyed
   hash of the normalized address. It holds the same entries and never the address. The list asks for the addresses
   the person has confirmed now (`ownedConfirmedEmailsOf`), so a grant made before the account exists shows once the
   address is confirmed, and stops showing to a person who no longer holds it. The key is derived from a secret the
   gateway already has, under a label of its own. While that secret rotates, the list reads under both keys; the
   entries are sent again under the new key, and then the old objects are cleared.
7. **Finding a person's object** (account id to personal workspace) extends an answer the control plane already gives.
   No new Convex table, index, function or route. It has three answers:
   - *Found*: send.
   - *Not yet* (the account has no personal workspace, or the control plane did not answer): stay owed and try later.
   - *No such account*: final. The entry is cleared and counted in the log.
8. **A member's names on rows have their own rule.** `rowNames` in `reach` is part of what a member's session is judged
   by, so point 9 does not cover it. For a workspace on its object:
   - The workspace object is their only writer; a `reach` push from Convex leaves them alone.
   - It sends a member's whole current set of names, never a change to it, ordered as in point 4.
   - It sends on every add, removal and role change of a grant that names the member, by account, `group`, `members` or
     an address they have confirmed, and when they join or leave a group. The control plane says which addresses are
     theirs, as it does for a reader's.
   - It also sends when a member joins or leaves the workspace, and when an address they have confirmed is added,
     removed or moves to another account. The control plane tells each workspace object they are a member of about an
     address change, and keeps trying until it is told.
   - It has its own outbox entries, one per member, so a waiting grant or membership change is never replaced. The
     object's own membership write (`serveMembers.js` `owe`) carries no names, and must not clear the ones held.
   `files.tree-copy-stopped` stays off until this is live.
9. **An entry only suggests.** It carries no rule, title or path, only the row's key, its order and the grant's date for
   sorting, and opens nothing. `ws.grants.view` judges every item on every list, with the block rule. An item is listed
   only when the answer's `names` hold that row's own name for the caller and the path opens. A note whose own grant was
   removed, but whose folder is still shared, is reached through the folder and is not an item of its own. An item the
   object refuses or cannot answer is not listed. No privacy rule changes.
10. **Who shared it, and when, come from the workspace object.** The list shows the sharer and sorts by the date
    (`grantedInbox.ts`). `ws.grants.view` adds both for the row's grant that names the caller, never one the block rule
    drops. The object already holds `grantedBy`. It has no date, so `user` and `email` grantees gain `grantedAt`: the
    access push carries `nodeAccess.at`, as it came to carry `grantedBy`, and the object stamps the grants it writes
    itself. The mirror carries the object's date to Convex, so both sides hold the same one, and the records #1640 lays
    back over a push keep the writer and the date. A set says whether its rows carry dates, as `granters` does for
    writers. Every object-home workspace must hold a dated set before the copy stops, because only Convex has the dates
    of older grants.
    - *A dated set arrives at a higher version.* The object refuses a push at a version it minted itself, so a dated
      push at that version would never be kept. The dates step rebuilds each workspace's snapshot, which raises its
      access version, and then pushes it. It reports how many workspaces are still undated, by count only, and the
      backfill waits for a workspace until it has a dated set.
    - *An unchanged grant keeps its sharer and date.* A grant that a list change leaves as it was keeps both, on both
      sides. A new grant, or one given another role, takes the editor and the time of that change. The mirror carries
      both for each `user` and `email` grant it changes, and Convex's writer keeps both for the grants it does not
      change. This is live before the dated sets are pushed.
11. **An open list follows.** An entry kept or removed in the person's object tells the app the list changed, as a
    `sharedToMe` change does today, so a new grant shows without a reload. An address entry has no such signal; it shows
    the next time the list is read.
12. **Deletion takes the entries with it, and ends the sends.**
    - *An account:* its table goes with its object. "No such account" then ends anything still owed to it, and a
      deleted person's object refuses a late entry instead of starting again.
    - *A workspace:* its outbox is inside it, so its removals are owed before it is erased. The erase takes every grant
      away, sends, and finishes only when nothing is owed. If a recipient cannot be reached, what is left is handed to
      the deletion's own stored job in the control plane, which already retries, and the object may then go.
    - *Leftovers never hold up a deletion.* When that job stops trying, they are dropped and counted in the log. The
      list skips an entry whose workspace no longer exists, without asking its object, and clears it.
13. **Limits.** The list judges at most 200 entries at a time, newest first, as today's reads at most 200 grants, and
    says when there are more. Entries are asked of each workspace object together, not one call an item.

**Cost.** For Shared with me only `user` and `email` grantees send anything (at most 100 on a row), batched per
recipient. `group`, `members` and `accounts` grants send no Shared with me entry, and a rename or move sends nothing.
Point 8 is separate: a `group` or `members` grant sends each member it names one set of names.

**Order of work.**
1. This entry.
2. Dates on the held grants (point 10), after the pending change to `accessRows.js` (#1640) is live, so that they are in
   place before the backfill. The pushes are paged and spread out, and a workspace whose push was refused is pushed
   again until it holds a dated set.
3. The writer and its outbox, with a member's names (point 8), after the pending change to `accessRows.js` (#1640) is
   live.
4. A backfill from each object's own rows, paged and spread out, with `@supa` last and outside its evening peak. It
   uses the same entries and order, so running it twice changes nothing. A set without dates waits for its next push.
5. A comparison, per person, of the list from Convex's indexes with the list from the entries: the items, and each
   one's sharer and date. It reports counts only.
6. The reader, behind `shares.shared-list-from-object`, off for everyone. The flag is added only then, because a flag
   lasts seven days. Staff get it once the comparison shows 0 missing, 0 extra and 0 different, then everyone after a
   clean staff run. `files.tree-copy-stopped` waits until the list is on for everyone.

**Rollback.** Turn the flag off and the list reads Convex's indexes again. That works only while the copy is written,
which is why the copy stops last. The entries can stay: nothing else reads them.

**What a "simplification" would cost.** Having Convex pass mirrored grants on keeps the list on the copy that is being
stopped. Writing into `sharedToMe` loses grants on the next push. Reusing `ws_reach_outbox` loses membership changes.
Keying by path resends on every rename and leaves stale items. Ordering by version alone lets a late add undo a
removal. Trusting an entry without asking the workspace object would show a grant that was taken back.

**Tests that fail if reversed (to be added with the code, each failing without it).**
- *Order.* An add and a remove arriving in either order, twice, or late end in the right state, at different versions
  and at the same one. So do a remove and a new grant that both arrive late.
- *Sending.* A send that fails is still sent after the object restarts. A grant whose write rolled back sends nothing.
  A change made while a send is in flight is still sent. One recipient that keeps failing does not hold up the others.
- *Sources.* `ws.write.access`, `ws.write.dropGrantee`, an access push from Convex, and a change made later in that
  push's transaction each send the change.
- *Restore.* A restored object with an older version sends nothing until it has a new one, and is then believed.
- *Separate tables.* A Convex push of `sharedToMe` leaves grants alone, and a share survives its note's grant being
  removed. A waiting grant and a waiting membership change for one person both arrive.
- *Addresses.* An address granted before its account exists shows the item once confirmed, and stops showing it to a
  person when the address moves to someone else. During a key rotation the item shows throughout.
- *Folders and moves.* A folder grant shows, including a folder with no note id. After a rename or a move the item has
  the new path, with nothing sent again.
- *Stale entries.* One opens nothing and is not listed, including for a blocked sharer or a removed grant, and for a
  note whose own grant was removed while its folder is still shared.
- *Sharer and date.* Both match today's list, for a grant from a push and for one the object made. A set without dates
  is not backfilled. A dated push reaches a workspace whose last access change was its own. Adding one person leaves the
  others' sharer and date unchanged on both sides, including after the next push.
- *A member's names.* An add, a removal and a role change each bring them up to date, through an account, `group`,
  `members` and `email` grant and a group change, in either order of arrival. A member who confirms an address gains its
  names, and loses them on giving it up. A new member gets the names from `members` grants. A membership write leaves
  the names held as they were.
- *Backfill.* It can run twice, and resumes after a restart.
- *Open list.* A new grant to an account appears without a reload.
- *Deletion.* Deleting an account or a workspace removes its entries. An entry owed to a deleted account ends, and a late
  one does not bring its object back. A workspace whose recipient never answers is still deleted, and its leftover entry
  is not listed and is cleared on the next read.
- *Silence.* A `group` or `members` grant sends no Shared with me entry.
