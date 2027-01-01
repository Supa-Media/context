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

**Since 2027-01-01** Convex renders no rules at all: `nodesPrivacy.authority` is deleted, `/gateway/binding` never
sends `privacy`, for any workspace, and the notice before a copy, move or archive (`lib/nodes/opening.ts`) compares
settings in the object alone. Where the object does not answer, the gateway judges everything private and the app says
it can't tell who would be able to open it. An AI client's move the object can't judge is not made
(`/gateway/privacy` answers 503). Convex still states the access a new object opens with (`lib/nodes/firstAccess.ts`:
no setting, or those somebody without storage made before then), and the object checks it against its own rendering
before it takes it. Tests:
`apps/convex/__tests__/bindingPrivacyStopped.test.ts`, `sharedFoldersOpening.test.ts`, `nodes/firstAccess.test.ts`.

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
5. Grant resolution for outsiders follows as its own entry and PR.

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

*Done (2027-01-01):* Convex judges no outsider any more. `lib/grants/outsider.ts` and its callers' fallbacks are gone,
so `served: false` refuses, whatever the workspace's home. What follows is how it got there.

**Before.** Everything an outsider (an account that is not a member, named on a row by account or confirmed address)
reached was decided in `apps/convex/functions/lib/grants/outsider.ts` from Convex's copy: `guestViewOf` reads the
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
   formerly the same as Convex's): given the caller's account id and confirmed addresses, the names they hold there, the guest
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
   `apps/mcp/test/accessWrite.test.mjs`.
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
   next slices. Tests: `apps/convex/__tests__/grants/grantsFromObject.test.ts`.

   *Launched for everyone (2026-12-26, SUPA-483):* the switch is gone. Every object-home workspace's grants are judged
   by its object; `served: false` still asks Convex while the copy is kept.

**Rollback.** None to Convex: its rows stopped on 2026-12-26.

**What a "simplification" would cost.** Reading the object's rows without the granter would reopen grants from
people the caller blocked. Keeping the global indexes would leave `files.tree-copy-stopped` unable to turn on, since
those indexes only exist on the copy.

**Test that fails if reversed (to be added with the code).** An object-home grant read touches no
`nodeAccess` or `nodes` row; a grant removed in the object refuses; a grant written by a blocked account opens
nothing; an object that cannot answer opens nothing; on a parity fixture a guest gets the same decisions as before.

### A workspace object tells people about their grants itself (2026-12-24; built 2026-12-31)

*The design of 2026-12-24 was longer: a table in each person's object, a lookup object for addresses, a live signal and
a backfill step. What was built keeps its rules and drops its parts that only served two copies, after the owner asked
for Convex to go without fallbacks (2026-12-30).*

**Why.** Shared with me found a person's grants through Convex's `nodeAccess` indexes. Those rows stopped changing on
2026-12-26, so nothing shared by name since then was listed, though its link opened.

**What.**
1. **One inbox per account and per address** (`apps/mcp/src/workspaceStore/grantInbox.js`): a small object,
   `inbox:<code>`, named by a hash keyed with a secret the gateway already has, so it gives no address away. It holds,
   per workspace, the tokens of the rows naming that person, and nothing else.
2. **The workspace's object tells it** (`grantNews.js`). A trigger on `ws_access` marks the change in the transaction
   that makes it, whichever writer it was, so a write that rolls back tells nobody. The one alarm then sends each person
   named by a `user` or `email` grant **the whole of what this workspace grants them now**, never a change to it. A
   failed send is owed for that person alone and sent as it then stands, a minute later and up to six hours apart.
   `group`, `members` and `accounts` grants tell nobody here: they reach people in the workspace.
3. **An entry's order only rises** and never falls behind the clock. A late entry is refused, an emptied one stays as a
   marker, and a restored object is believed again.
4. **The backfill is the first wake.** An object that has told nobody starts marked, and so does one whose secret
   changed, since every inbox then has a new name.
5. **An entry only suggests; the workspace judges.** `sharedTitles.now` (`lib/shares/objectGrants.ts`) asks the person's
   own object for their inboxes (`person.shared.find`, for the addresses they have confirmed now), then each workspace
   named that still exists for the rows naming them still (`ws.grants.list`, `grantView.js`), with the rule and the
   block rule that opening one has. A row reached only through a shared folder is the folder's to show. The path, title,
   sharer and date come from the workspace, so a rename needs nothing sent. No privacy rule changes.
6. **Limits.** 200 rows a workspace, newest first, and the 50 workspaces told of most recently. A workspace that does
   not answer is left out of that answer and the rest stand.
7. **No live signal.** A new grant shows the next time the app opens.

The live list (`shares.listSharedWithMe`) is the shares sent by name, which Convex holds, and nothing else (2027-01-01).
Their titles come from the same answer, each read by the share's note id: a share made to a person opens its note
wherever it lives (`readPath.ts`), so its title may be told, and a note that later took its path is never titled.

**What a simplification would cost.** Sending changes instead of the whole would need every one to arrive, in order.
Listing from the inbox without asking the workspace would show a grant taken back, or one from somebody blocked.
Asking for a workspace that no longer exists would make an empty object in its name. Letting the control plane's door
reach an inbox would let it tell a person anything (`door.js` `GATEWAY_ONLY`).

**Tests.** `apps/mcp/test/grantNews.test.mjs`, `apps/convex/__tests__/sharedTitles.test.ts` and
`apps/mobile/__tests__/useSharedWithMe.test.ts`, each with its sabotages.
