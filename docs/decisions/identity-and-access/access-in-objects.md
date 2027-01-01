# Who may reach what lives in the objects, one copy

Decided by the owner, 2026-11-01 (23:08–23:30 UTC). The contract every thread
codes against is `apps/mcp/src/workspaceStore/access.js`; this page is why.

## The decision

Members, roles, groups, invites, AI client connections (grants) and shares by
name have **one copy, in the Durable Objects**, never in Convex once a
workspace or person is switched. Clients and the gateway read and write them
there. Convex keeps sign-in, OAuth client registration, billing and audit.

- **The person object** is the personal workspace's own object,
  `workspace:<personalWorkspaceId>`. It keeps `reach` (every workspace and
  group chat the person is in, with role and groups), `sharedToMe` (notes and
  folders shared to them from other workspaces) and `connections` (their AI
  clients' grants, token hashes only). It is the authority for connections.
- **The workspace object** keeps `members` and `invites` and is the authority
  for membership. Once its access is switched, it checks the caller's
  membership itself on every read, so a stale copy of `reach` in a person
  object can never let anyone in.
- Every object is placed in eastern North America (`enam`).

A request is then: token → the person object (who, which workspaces, which
role) → the workspace object (rules and text). No Convex call.

## Tokens name their person object

`cat1.<personalWorkspaceId>.<secret>` (access) and `crt1.…` (refresh), the
secret 32 random bytes. The id is a locator, never proof: the object answers
only for a sha256 it holds, and the hash covers the whole token, id included.
Changing the id sends the hash to an object that does not hold it; changing
the secret changes the hash. Both get the refusal a token that never existed
gets, so no signature is needed and none is kept.

Old tokens (`cat_…`, `crt_…`) keep working. An old access token resolves
through the control plane until it expires (an hour for a client's). An old
refresh token is found through a small `token:<sha256>` object that names the
person object, written when the connection is copied across. New-format tokens
are minted only for a person whose access is already in their object.

## Writes that touch two objects

The authority is written first, then the copy, with one clock (`at`) on both;
the change is done only when both landed (`writeBoth`). Membership: workspace
object first, person object second. So a removed member is refused on their
next request even while the copy is on its way, and a failed copy fails the
call so it is retried, never reported done.

## A switched person's connections

The gateway makes, refreshes and revokes them in the person object
(`apps/mcp/src/oauth/objectGrants.js`). A new connection: the control plane
makes the grant row first, written behind (its id is the connection's, and it
re-checks membership and clamps scopes as it always has), then the object
keeps the connection; if the object refuses it, the row is revoked. A refresh
rotates in the object (client, reach and reuse checks there), then the copy
follows; a copy that fails to follow is logged, never a failed refresh, since
the old refresh token is already spent. A revocation is the object first, then
the copy, because an old access token still resolves through the control plane
until it expires. The control plane refuses to rotate a switched person's grant
and hands a revocation back to the gateway with the grant's id.

The grants the control plane mints itself, the app's own sign-in and a phone's
cards key, follow the same order from the action that mints them
(`apps/convex/functions/lib/accessHandOff/objectMint.ts`): the tokens name the
person object, the row is written behind with the mint's usual checks, the
object keeps the connection, and if it does not the row is revoked and the
mint fails, so no token goes out that the authority does not hold.

Every read in the app waits for its own sign-in, so that mint makes as few
trips as those checks allow (2026-12-23): one read answers who has a live
session and where their connections are decided, the mutation that writes the
grant answers the row the object keeps, and the door's ticket is made while
the grant is. The order that matters is kept: the door is called only after
the grant is answered, the ticket opens only the signed-in person's own
object, and a refused grant leaves a ticket nobody holds, which expires.
Attacked in `apps/convex/__tests__/consoleMintDoor.test.ts`.
The object keeps the app's connection without a refresh-token index: that hash
is of a value nobody was given, so the index could never be asked for, and
writing it made a new object, for good, on every mint.

A 1:1 text's grant is put by nobody (`NEVER_PUT` in the gateway): the object opens it
itself, for a phone it holds that is not paused (`personTexting.js`). Where no text came
in (the app's chat with Tex, a job's next part, a run answering their mail) the control
plane has it opened for the person the object belongs to (`openFor`), by the same record.

## A group chat's connection (2026-12-31)

A Tex group chat's turn reads by what the control plane works out as it mints the
turn's token: the chat's home, and each workspace it reaches with the people it is
judged by. The object of the person the turn acts as can keep that connection and
answer its session whole (`apps/mcp/src/workspaceStore/chatConnection.js`), so a chat
needs no second list of workspaces. The person's own `reach` is never read for it.

- One row a token, gone after its fifteen minutes. A job's report mints while the
  turn that asked still runs, and neither changes what the other reads.
- Who is still a member is asked at every open. Each workspace answers for the row's
  `people`, or its `readers` where a guest is in the chat, and closes when one left or
  is below the role they had as it was put.
- What only the control plane knows (who is in the chat, that it is muted, that
  somebody in it paused texting) is put again by it as it changes, under the same key:
  the turn then reads less, or ends. Texting paused by the person the turn acts as
  also ends it here at once. A guest's invitation by number taken back is not asked
  again within those minutes.
- The object holds a row to a chat's shape: read and write at most, one home, no
  names outside it, never a personal workspace as its owner.

The control plane mints one for every turn, job report and lab text of a chat whose
person's access is on their object, and hands out the token only once the object has
taken the row. If it hasn't after two tries, the turn is told 503 `connection_not_kept`
and there is no token: falling back to the control plane's own would keep the second list
alive. A person not switched yet still gets a token the control plane answers.

A change to the chat (who is in it, stopped or started, a phone's sign-in paused or let
back, its grant removed in the app) queues one telling (`accessTakeAways`, kind `chat`),
which works out every running turn of that chat again from the rows as they are then.
Each token is told by itself, so one person's object that does not answer keeps nobody
else's from hearing. It is tried again until all have. An end told before its sign-in
arrives is asked again until it lands.

Attacked in `apps/mcp/test/chatConnection.test.mjs` and
`apps/convex/__tests__/accessChatMint.test.ts`.

## A scheduled turn's connection

Since 2026-12-31 a scheduled turn's grant (a routine, a check-in, a night) is
held by its person's object. The control plane still asks whether the run may
start and writes its row; the object keeps the connection and the token names the
object (`accessHandOff/jobMint.ts`). One the object does not take is
never handed out, and leaves no row; there is no second answer to fall back to. A put is given up
after 8 seconds and asked twice, since Tex waits 30 for its answer; a routine that
got none is due again in a few minutes. An end the object missed is queued like a
removal (`connection.ts`), and its row is not used again. The control plane's
copy of a person's connections carries neither kind (`CONVEX_ONLY_CLIENTS` in
Convex, `CONTROL_PLANE_CLIENTS` in the gateway, held equal by a test), so a full
copy never takes one away.
This is a step to one list of a person's workspaces instead of two: the copies
went apart once, and a workspace on a Mac would not open on a phone.

## A bounded token (2027-01-01)

Three tokens stand for one piece of work and no sign-in of a person's: a seat run
answering an ask in one note's mail, one part of a job on a computer, and a bot's
helper. Each is kept by the object of the person it acts for, in a table of its own
(`apps/mcp/src/workspaceStore/personBound.js`), so the session it opens is built from
the one list of workspaces that object holds.

- The row says what the token is for and never what it reaches. That is worked out at
  every call: a seat run reaches the one shared workspace its ask is in, below owner,
  with no names, to read and write at most; a computer run reaches what the person's
  texts do; a helper what its bot does.
- It ends with what it stands on: texting paused or a phone unlinked ends the first two,
  for good, and removing the bot ends its helpers. So does leaving the workspace.
- The control plane decides who gets one and hands out no token its object did not keep
  (`lib/accessHandOff/boundMint.ts`). An end of its own (the part finished, the helper
  closed, the computer removed) is queued and tried until the object has it.
- An ended token stays ended: a keep still on its way never brings it back, and one made
  before the person's texts ended is refused when it lands after.
- A computer run stands on the person's own texts alone. A group chat starts none.

Kept among the person's connections instead, a token bounded to one workspace would be
one missed check away from opening them all, and would show in every list of them.
`apps/mcp/test/boundTokens.test.mjs` and `apps/convex/__tests__/accessBoundMint.test.ts`
fail when any of this is undone.

## Deleting an account or a workspace

A mutation cannot call an object, so a deletion that touches any scope on
`object` is queued (`accessTakeAways`) and reported done; an action removes
the members and invites and revokes the connections in every object it
touches (on `dual` too), then deletes Convex's rows behind them in one
transaction (`functions/accessTakeAway.ts`). An object that does not answer is
retried with backoff and the deletion stays queued: Convex never says someone
is gone before their objects do.

Only the person who connected an app may remove that connection. The same
queue still finishes earlier removals accepted from workspace owners
(`functions/lib/accessHandOff/connection.ts`). `revokeGrant` answers
`pending`, never `revoked`, until both have taken it; the connection stays in
the lists with where its removal stands, and pressing again tries the one queued
removal at once. Showing it gone sooner would hide something that may still
work. Attacked in `apps/convex/__tests__/connectionRemoval.test.ts`.

Every try on this queue is booked together with a look back at it
(`functions/lib/accessHandOff/tries.ts`). A try is an action, which can throw or
never run; the look back is a scheduled mutation, which always runs, and it
counts a try nobody heard from and books the next. Without it one lost run would
leave an entry waiting for ever.

A member who leaves because their sign-in domain was dropped goes through the
same queue. A fold (one person's two accounts made one, inside the sign-in
flow that proved it) is the one change written to Convex first, because the
flow goes on using its result: both sides of it are the same person, so an
object briefly holding the old account, or not yet the new one, lets nobody in
who was not already in. Only that fold's own membership rows pass the guard;
the queue then puts and removes them in each object
(`functions/lib/accessHandOff/fold.ts`).

## Convex keeps a read-only copy of membership

Decided by the owner, 2026-11-02: Convex's own membership checks (about 160
call sites in queries and mutations, which cannot call an object) keep reading
Convex's rows, kept as a read-only copy that is written before an object's
change reports done (`functions/accessMirror.ts`). The object stays the
authority; nothing writes the copy except behind it.

The one other way in is a change that only lets someone in. Joining and
invitations are born deep inside Convex mutations (an accepted link, a domain
join, a phone sign-in, a Tex group chat's invite), so at `object` they are
still written to Convex first, and the push puts each joined member and each
changed invitation in the object row by row, as Convex holds it when the push
runs (`functions/lib/accessHandOff/adds.ts`, `functions/accessObjectPush.ts`).
Nobody is let in until the object holds the row. An invitation's link is only
ever checked against Convex's copy, so an invitation revoked, declined or
accepted in Convex is already spent, and the object's list follows. Joining a group, and a new group nobody is in yet, count as joins. Anything
that takes access away or changes it for someone already in (a removal, a role
change) is still refused in Convex and goes to the object first. Leaving a
group, deleting one, and a Tex chat guest leaving the chat's group take access
away too, so at `object` they are queued like a deletion: the queue puts each
leaving member's row without the group in the object, then deletes Convex's
group rows (`functions/lib/accessHandOff/ungroup.ts`).

## Readers who are not members (2026-11-02)

A workspace object judges three kinds of reading. A member's is checked against
the object's own members. A guest's (a pin reader, `READS_AS_GUEST`) is judged by
the guest rules the object holds. A Tex guest chat's (`READS_AS_CHAT`) is judged by
those same guest rules, rendered with the chat's own names exactly as the control
plane renders them (`apps/mcp/src/workspaceStore/chatRules.js`, mirroring
`functions/lib/nodes/chatFolders.ts`). A row the chat holds a token for reads as
`team`, and every other row as `private`. A chat that sends no names sees nothing. Guest
and chat readings never use the member rules, so no reader is widened. The gateway
resolved who the reader is, just as it does for a member's `userId`. The object
also records whether the workspace holds a data key (`encryption`: `none` |
`keyed`; `keyed` sticks, and it is written before the first key is made), so a
reader knows when it must ask the control plane for the key.

## The names a grant on a row gives travel with reach (2026-11-02, ended 2026-12-31)

**No longer so.** The rows are the workspace object's, so it says who is named on them as it is opened
([object-row-writes](../storage-and-credentials/object-row-writes.md#a-members-names-come-from-the-rows-themselves-2026-12-31)).
The control plane works none out, sends none on reach and sends nobody's reach for a grant. What follows is why the
names were once copied; the sockets' rule still holds.

A grant on a row (a note or folder shared to a person by name, a group, every
member, or a Tex chat's sealed home naming its people) gives each holder a
name, `#<noteId>` and `#<noteId>!edit`. The control plane's session gives the
app's own client these names (`grantedNamesFor`); the person object's session
gave only the groups, so once access moved into the objects the app opened no
chat home and no note shared to the person by name inside a workspace they are
a member of. Each reach row carried those names until 2026-12-31. The workspace now says who is named on its notes at every
open, to the app's client and every AI connection ([ai-connection-names](../privacy-and-sharing/ai-connection-names.md),
[a member's names](../storage-and-credentials/object-row-writes.md)), so no reach row holds any and a grant sends nobody's.

The app's live sockets (`live/treeRoute.js`, `live/accessRoute.js`) refused
any reader holding a name that begins `@#`, meant for pin readers and Tex guest
chats. A row token begins the same way, so they now refuse only those readers'
markers (`live/readerNames.js`), and carry a member's row names to the object.
A reader carries at most 1,200 names.

Test: `apps/convex/__tests__/accessHandOff.test.ts` (a grant sends nobody's reach).

## A bot's login goes with its connection (2026-12-23)

Which bot a connection is lives in the workspace's object, and the connection
in its person's, so neither knows alone that a login is over. A login used to
go only when its own connection unbound itself; the rest stayed, and at 200 a
bot signing in on a new connection was refused (SUPA-292). Now
(`apps/mcp/src/workspaceStore/botLogins.js`):

- **Revoked**: the person's object tells every workspace in its `reach` at
  once, whichever door revoked it. The call is best effort.
- **Expired or gone**: the workspace asks its members' objects about the
  connections it holds logins for, once a day, and at once when a bot would be
  refused for want of room. The first run cleared what had piled up.
- **An access token past its time is not an ended connection**, because an AI
  client refreshes it. Only the app's own client and a managed bot run never
  do.
- **Nothing is guessed.** A connection nobody names is cleared only when every
  member's object is the one copy of their connections, answered, and does not
  hold it.
- **The count is an owner's**: `manage area { bot_logins: true }` answers
  counts and never a name or an id, judged in the gateway and again in the
  object.

Test: `apps/mcp/test/botLoginsEnd.test.mjs`, sabotage-checked: clearing by
expiry alone, clearing on a silent member, and dropping the object's own owner
check each fail it.

## What a simplification would cost

- Keeping a second copy in Convex "for safety" is two answers to who may read,
  and the direction they disagree in is a removed person still reading.
- Judging a guest or a chat by the member rules, or a chat without its names,
  shows them rows only members may read; `apps/mcp/test/workspaceReaders.test.mjs`
  pins each audience.
- Trusting the token's id, or the person object's `reach`, without the
  workspace object's own membership check, makes a stale or forged locator a
  way in. `apps/mcp/test/accessContract.test.mjs` pins the token format and
  the write order; the person object's tests pin the tampered-token refusal,
  cross-tenant isolation and revocation on the next request.

## Shared with me read marker (SUPA-93)

The personal workspace object stores the last visit in its own metadata, separate from the shared rows replaced by
snapshot pushes. The existing Shared with me flag and person access home select the object path. The access socket
serves `shared_seen` and accepts `mark_shared_seen` only for the pinned person. The object uses its own clock and
only advances the mark. Marking an inbox read never changes a grant or makes an item visible.

Until the first object mark, the app reads the previous Convex timestamp so an upgrade preserves unread status.
Afterward, a served marker needs no Convex query or mutation. With the flag off, no personal workspace, or a socket
that does not serve the topic within two seconds, the app falls back to the old marker. The two stores do not
mirror each other. A legacy device or a rollback may therefore show an old unread dot until the next visit.
