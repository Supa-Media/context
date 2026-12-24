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
`apps/mcp/test/privacyFromObject.test.mjs`, `apps/convex/__tests__/privacyFromObject.test.ts`.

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
   answer (`ws.grants.view`) still opens it to the caller. The global indexes are read only for workspaces not on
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
   reader answer (`/gateway/grant-reader`) names who the caller blocked, so a reader with blocks is judged by the
   object instead of sent back to Convex; a held set without `granters` is not served to such a reader, and the
   gateway asks Convex as before. Still behind `shares.granted-in-objects`. Tests:
   `apps/mcp/test/grantView.test.mjs`, `apps/mcp/test/grantReadRoute.test.mjs`, `apps/convex/__tests__/grantReader.test.ts`.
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
   gateway route can do. Counts only. Tests: `apps/convex/__tests__/grantsParity.test.ts`.
   *Reader switch added, flag off (2026-12-24):* `shares.grants-from-object` (no `defaultOn`, no `staff`). Where it is
   on for every member of an object-home workspace (or `everyone`), `shares.readGrantedNote`, `writeGrantedNote` and
   `listGrantedFolder` take the grant from the object's `ws.grants.view` (`lib/grants/fromObject.ts` `resolveGrant`;
   the reader's addresses, blocks and reviewer status from `grantReader.objectGrantReader`), and a listed folder's
   children from its `list` answer. `served: false` asks Convex as before; once the copy has stopped (`copyStale`) the
   object judges whatever the flag, and `served: false` refuses. An unreachable object fails the read; it never
   answers from the copy. The Shared with me list (`outsiderGrantsFor`) and the other `guestViewOf` callers are the
   next slices. Tests: `apps/convex/__tests__/grants/grantsFromObject.test.ts`.

**Rollback.** Turn the flag off: `guestViewOf` reads Convex's rows again, which stay written until
`files.tree-copy-stopped` is on.

**What a "simplification" would cost.** Reading the object's rows without the granter would reopen grants from
people the caller blocked. Keeping the global indexes would leave `files.tree-copy-stopped` unable to turn on, since
those indexes only exist on the copy.

**Test that fails if reversed (to be added with the code).** With the flag on, an object-home grant read touches no
`nodeAccess` or `nodes` row; a grant removed in the object refuses; a grant written by a blocked account opens
nothing; an object that cannot answer opens nothing; on a parity fixture a guest gets the same decisions as before.

### A workspace object tells people about their grants itself (2026-12-24)

*Status: design approved by Torvalds (CTO) on 2026-12-24; the second engineering approval is Bug Basher's, on the pull
request that adds this entry. Not built. SUPA-93 step 2. It replaces decision 2 of the entry above and applies the
owner's 2026-12-22 decision: the source moves, the privacy rules do not. If building it shows a rule has to change, it
stops and asks.*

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
- A member's names from a grant on a row (`rowNames` in `reach`) are not updated after an object-made grant either.

On 2026-12-24 a production comparison found `sharedToMe` different in 7 of 182 access copies (counts only, so the cause
of those 7 is not shown).

**Decision.**
1. **Its own table.** The person's object gets a table for grants that only workspace objects write. Convex never
   writes it, and a push of `sharedToMe` or `reach` leaves it alone.
2. **A stored outbox.** The workspace object records what it owes in the same transaction as the grant change, so a
   write that rolls back sends nothing and a restart loses nothing. It is sent as its own job on the one alarm
   ([one-alarm-scheduler](./one-alarm-scheduler.md)), and a failed send stays and backs off as member sends do. It
   holds one entry per recipient and row, and sends the row's current state for that recipient. It is not
   `ws_reach_outbox`: that keeps one entry per person and workspace, so a grant would replace a waiting membership
   change.
3. **Every change to the held access set feeds it:** `ws.write.access`, `ws.write.dropGrantee`, and an access push from
   Convex that is kept (`accessRows.js`), by comparing each row's `user` and `email` grantees before and after.
4. **Order comes from the access version.** An entry carries the version it was true at, and the recipient ignores an
   older one. A removal leaves a marker at its version, so a late add cannot bring a grant back.
5. **Keyed by workspace, kind and token, never by path.** The token is the one `ws_access` uses: the note id, or a
   folder's row id when it has no note id. A rename or a move therefore sends nothing, and the list takes the path and
   title from the workspace object. `ws.grants.view` finds a row by note id or path today, so it must also accept a
   folder's token.
6. **An address has a small lookup object of its own,** as an old share link has (`shareIndex.js`), named by a keyed
   hash of the normalized address. It holds the same entries and never the address. The list asks for the addresses
   the person has confirmed now (`ownedConfirmedEmailsOf`), so a grant made before the account exists shows once the
   address is confirmed, and stops showing to a person who no longer holds it. The key is derived from a secret the
   gateway already has, under a label of its own. Rotating that secret needs the entries sent again (the backfill).
7. **Finding a person's object** (account id to personal workspace) extends an answer the control plane already gives.
   No new Convex table, index, function or route. An account that cannot be resolved yet stays owed; it is never
   dropped silently.
8. **A member's names are covered before the copy stops.** An object-made grant to a member must also bring that
   member's `rowNames` up to date. `files.tree-copy-stopped` stays off until it does.
9. **An entry only suggests.** It carries no rule and opens nothing. `ws.grants.view` judges every item on every list,
   with the block rule, and an item it refuses or cannot answer is not listed. No privacy rule changes.
10. **An open list follows.** An entry kept or removed in the person's object tells the app the list changed, as a
    `sharedToMe` change does today, so a new grant shows without a reload. An address entry has no such signal; it shows
    the next time the list is read.
11. **Deletion takes the entries with it.** Deleting an account removes its table. Deleting a workspace removes its
    entries from every recipient, address lookups included.

**Cost.** Only `user` and `email` grantees send anything (at most 100 on a row), batched per recipient. `group`,
`members` and `accounts` grants send nothing. A rename or move sends nothing.

**Order of work.**
1. This entry.
2. The writer and its outbox, after the pending fix to `accessRows.js` is live.
3. A backfill from each object's own rows, paged and spread out, with `@supa` last and outside its evening peak. It
   uses the same entries and versions, so running it twice changes nothing.
4. A counts-only comparison, per person, of the list from Convex's indexes with the list from the entries.
5. The reader, behind `shares.shared-list-from-object`, off for everyone. The flag is added only then, because a flag
   lasts seven days. Staff get it once the comparison shows 0 missing and 0 extra, then everyone after a clean staff
   run. `files.tree-copy-stopped` waits until the list is on for everyone.

**Rollback.** Turn the flag off and the list reads Convex's indexes again. That works only while the copy is written,
which is why the copy stops last. The entries can stay: nothing else reads them.

**What a "simplification" would cost.** Having Convex pass mirrored grants on keeps the list on the copy that is being
stopped. Writing into `sharedToMe` loses grants on the next push. Reusing `ws_reach_outbox` loses membership changes.
Keying by path resends on every rename and leaves stale items. Trusting an entry without asking the workspace object
would show a grant that was taken back.

**Tests that fail if reversed (to be added with the code, each failing without it).**
- An add and a remove arriving in either order, twice, or late end in the right state.
- A send that fails is still sent after the object restarts. A grant whose write rolled back sends nothing.
- `ws.write.access`, `ws.write.dropGrantee` and an access push from Convex each send the change.
- A Convex push of `sharedToMe` leaves grants alone, and a share survives its note's grant being removed.
- A waiting grant and a waiting membership change for one person both arrive.
- An address granted before its account exists shows the item once confirmed, and stops showing it to a person when the
  address moves to someone else.
- A folder grant shows, including a folder with no note id. After a rename or a move the item has the new path, with
  nothing sent again.
- A stale entry opens nothing and is not listed, including for a blocked sharer or a removed grant.
- An object-made grant to a member brings their `rowNames` up to date.
- The backfill can run twice, and resumes after a restart.
- A new grant to an account appears in an open list without a reload.
- Deleting an account or a workspace removes its entries.
- A `group` or `members` grant sends nothing.
