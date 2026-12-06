# Gateway protocol: an agent sets a workspace up, and only a third party's sign-in needs a browser

## What is Context's own is doable through the MCP (Dev2, 2026-10-17)

Decided by Dev2, 2026-10-17: what is UI-only about Context itself should be
doable through the MCP, so Tex (which holds the same six tools) does not send
the person to a browser for Context. Only a third party's sign-in needs one.

The first cut is three `manage` actions, each a row in
`apps/mcp/src/tools/v2/actions.js` carried by a tool that is not one of the
six (see [six tools](./six-tools.md)):

- **`create_workspace`** `{ slug, name, dry_run? }` (`create_workspace`):
  a shared workspace owned by the person, with them as its only member.
  `dry_run: true` says whether the handle is free and claims nothing; a name
  check is a dry run of the create rather than a second action, the shape
  `move_notes` and `move_folder` already have. Where the deployment offers it,
  the same transaction starts the free bucket Context runs (as the app's
  workspace flow offers first), so the workspace is usable in a minute;
  elsewhere the answer says storage is the person's to connect in the app.
- **`layout`** `{ template: "para" | "business" | "product" }` or
  `{ folder: <built-in role> }` (`apply_layout`): the app's presets, and its
  "Add a folder". `business` is the five plus Clients and Teams and `product`
  the five plus Teams and Products, as the owner set the presets on
  2026-10-08; one built-in folder covers any other mix.
- **`connect_google`** `{ kind: "gmail" | "calendar" }` (`connect_google`):
  a link to Connected apps in the person's personal workspace, where they press
  Connect and sign in to Google.

Share links stay out: they let more people see something, and they have
their own gate. Invites came next (below, 2026-10-20). There is no "default
workspace" setting; every tool already takes `context: "@name"`.

## One handler, the person off the grant

The gateway decides nothing. Each action posts to `/gateway/workspaces/*`
(`apps/convex/functions/lib/gatewayRoutes/workspaces.ts`) with the connection's
own token; the route resolves it to a live grant, finds the addressed workspace
inside that grant's reach, requires `context:write`, and then calls the handler
the app's own mutation calls — `createWorkspaceHandler`,
`applyStructureHandler`, `startFreeManagedHandler`, the `addBuiltInFolder`
file operation — with the grant's person. Those handlers took the caller from
`requireAuthId`; they now take an actor id, and the app's mutations pass the
signed-in user. So the name rules, the reserved words, the per-person cap, the
rate limit and the owner check cannot differ between the app and an agent.
The folder is written at the grant's tier, clamped by role, as every gateway
write is ([grants and reach](../identity-and-access/grants-and-reach.md)).

## Google is a page, never an authorize URL

A Google connect is bound to the browser that starts it: the starting browser
keeps a completion secret that never travels through Google, and the callback
refuses without it ([grants and reach](../identity-and-access/grants-and-reach.md),
"A third-party OAuth callback carries a secret the browser kept"). An authorize
URL minted for an agent is one no browser holds the secret for, so it could
never complete; giving the secret to the agent would undo the binding that
stops a connect built by one person being finished by another. So the action
hands back the app's own page, and the person starts the connect there.

## None of the three widens

A new workspace's only member is the person; a layout writes folders and
`about.md` text Context wrote, chosen from a fixed list, so nothing the model
read can ride in it; and `connect_google` writes nothing. Until the owner
removed the widening gate on 2026-10-17
([agent egress](../privacy-and-sharing/agent-egress.md)) they were listed in
`NEVER_WIDENS` so it would not hold them as writes into another workspace;
with the gate gone, nothing holds them, and the list went too.

## A real create waits for the person's yes (2026-10-17)

Not widening is not harmless. A `create_workspace` that is not a dry run
claims an @handle, and handles never free up (retiring a name does not free
it; see [vocabulary](../vocabulary-and-workspaces.md)); it also spends one of
the person's ten owned-workspace slots. Run with no yes, any connected AI
client, or an instruction planted in a page it read, could squat names for
good and use the slots up. So the claim is held through the same approvals
as an email (`.context/approvals/pending/`, answered in the app at
`/approvals` or by a texted YES), by `handleClaimOf` in
`apps/mcp/src/tools/session.js`. It outlived the widening gate, which the
owner removed on 2026-10-17, because it was never about widening: it is about
irreversibility. `dry_run: true` claims nothing and is never held, so checking
a name stays free.

**It asked on every gateway, the old `EGRESS_APPROVALS = "off"` switch
included, and from every turn, a clean one included** (history: the switch
went with the gate). The owner switched the
gate off because ordinary writes into shared workspaces were being held, a
cost in friction for a risk the person can undo (a write can be edited back,
a visibility narrowed again). Neither holds here: a claim is rare, one per
workspace a person makes, and nothing undoes it. The switch is about
widening; this hold is about irreversibility, which the switch's reasoning
never covered, so honouring the switch for it would extend the owner's
decision past what it said. For the same reason a texted turn whose ledger is
clean still asks: a clean ledger means the person's own words asked for a
workspace, not that the model spelled the handle they meant, and a typo
claimed is a typo kept. Now one place: `handleClaimOf` holds every real
create unless it is the person's replayed yes.

**The texting assistant's onboarding keeps working.** The held call tells the
model the claim waits for the person's yes, the turn's answer ends with the
gateway's own one-line ask ("I need your OK: claim the handle @woodshop for a
new shared workspace (handles are permanent). Should I go ahead?"), and the
person's yes runs it through `agent/texEntryPoint.js` before any model, as for
every other held call. The cost is one text per workspace made. An MCP client is
told the person can approve it in the Context app and to call again with the
same arguments.

What a simplification would cost: letting the switch pass a claim, or a clean
ledger, puts every handle one injected sentence (or one misheard name) away
from being taken forever. Tests: `apps/mcp/test/egress.test.mjs` ("claiming a
handle always waits for the person, and a dry run never does");
`apps/mcp/test/workspaceSetup.test.mjs` ("create_workspace checks a handle,
then claims it ... once they say yes", "a dry run is never held, and a claim
is held even with the widening gate switched off", "Tex asks by text before
claiming a handle, and the texted YES claims it"), sabotage in its header.

## Tex invites people, and offers a shared workspace when work involves them (2026-10-20)

Decided by the owner, 2026-10-20: "a lot of users are going to be interacting
with context only through TEX ... once multiple people are involved, suggest,
hey, this is probably something that can be in another workspace. Even if it's
just one other person." Before this, Tex could make a shared workspace but could
not invite anyone, and nothing had it offer one, so a person who only texts
never made one and their work with others stayed in a personal workspace nobody
else could open.

- **`manage invite`** `{ people: [{ who, role? }] }` (`invite_member`), with
  `context` set to a shared workspace the person owns: `who` is an email
  address or a @handle, `role` editor (the default) or member, at most ten.
  It posts to `/gateway/workspaces/invite`, which clears the grant as the
  other routes do and calls `inviteMemberHandler`
  (`apps/convex/functions/lib/invitations/invite.ts`), the body the app's
  `inviteMember` now calls too. So the owner check, the string rules, the
  hourly limit, the pending cap and the `null` that keeps an invite box from
  being an existence oracle are the app's. A personal workspace is refused
  at the route: an agent never opens one person's workspace to somebody else.
- **`create_workspace` takes the same `invite`.** `createShared` makes the
  workspace and the invitations in one transaction, so a refusal for one
  string makes nothing at all, and one yes covers both.
- **Both wait for the person's yes, naming everyone.** An invitation is an
  email that cannot be unsent, which is the same reason an email waits
  (`tools/irreversible.js`, beside the handle claim it generalizes). The
  summary names each invitee and role ("claim the handle @woodshop ..., and
  invite ada@example.com as an editor (Context emails them)"), so a yes is to
  those people. It is not a sharing-judge call: the held yes is stronger, and
  judging it too would refuse Tex's offer before the person could answer it.
  Housekeeping refuses it (`mightWiden`), since nobody is watching.
- **The offer is the held call.** The texting assistant offers a shared
  workspace by calling `create_workspace` with `invite`, and the gateway's own
  ask is the question, so the person answers once: "Before I do that, I need
  your OK: ... Should I go ahead?" Nothing is created or sent before that yes.

What a simplification would cost: running an invite without the yes lets one
injected sentence email strangers in the person's name; letting the agent
invite into a personal workspace opens every note in it; a gateway-side copy
of the invite rules drifts from the app's and can leak who has an account.

Tests: `apps/convex/__tests__/controlPlane/workspaceInvite.test.ts` (one
transaction, owner only, personal refused, the same answer whoever the
strings name; sabotage in its header); `apps/mcp/test/workspaceInvite.test.mjs`
(held and named, released once, refused in words, the texted offer and its
one YES; sabotage in its header); `apps/mcp/test/agentWorkspaces.test.mjs`
("one workspace ... is still offered a shared one").

## The owned-workspace cap counts owners before it limits (2026-10-17)

`createWorkspaceHandler` (`apps/convex/functions/lib/workspaces/create.ts`)
used to read the first eleven of a person's memberships and then keep the
owner rows. Memberships come back in creation order, so someone who had
joined eleven or more workspaces before creating their own counted none of
their owned ones and never met the cap. The owner filter now runs before the
limit. No index covers `role` on `workspaceMembers`, so it is a filter on the
`by_user` range rather than a new index: the scan is bounded by one person's
memberships, which is small, and a schema index was not worth a migration for
it. Tests in `apps/convex/__tests__/workspaces.test.ts`: "a member of many
contexts who owns ten is refused the eleventh", "owning nine while a member
of fifteen still allows a tenth".

## What a "simplification" would cost

- **Calling `startGmailConnect` from the gateway and returning its URL** breaks
  the completion-secret binding, and every such connect fails at the callback.
- **A gateway-side copy of the name rules or the owner check** is a second
  copy that drifts; the gateway is dependency-free and cannot import them.
- **Dropping `NEVER_WIDENS`** puts every layout of a new workspace behind an
  approval on a gateway with the gate on, for a call that shows nobody anything.

## Answering an invitation (t116, 2026-12-01)

Asked by Billy for Tex onboarding: a person whose team is already on Context
should join that workspace, not make a second one. `manage join` lists the
person's own pending invitations and joins or declines one on their yes or no,
through `/gateway/workspaces/invitations` and the app's own
`joinByInvitation`. Only from their personal workspace as its owner, never a
shared workspace's grant or a group chat's. `orient` names a waiting one. The
list and every offer name the workspace by handle, name and role, never the
inviter or anybody in it, so an offer never says that a specific person uses
Context. In the app, somebody who already has a workspace is shown the same
offer (`features/invite/InvitationNotice.tsx`), which opens the invitation's
own page.

Not built yet, and the next slice: a request to join a workspace opened to the
person's verified work-email domain, which the owner approves. Until then a
domain-opened workspace is joined only from a link to it, as before.

## An owner manages a shared workspace's members (Agent parity, 2026-12-06)

What a person did only in the app's Members list, an owner now asks an agent for:
`manage` action `members` (tool `manage_members`), op `list`, `set_role` (editor or
member), `remove` or `cancel_invite`, by @handle or email. The route,
`/gateway/workspaces/members`, clears the grant as the invite route does (a live
grant with `context:write` reaching the workspace, a shared workspace, its owner)
and runs the app's own handlers as the person (`removeMemberAs`, `setMemberRoleAs`,
`withdrawInvitation`), so the rules and the audit row are the app's, with the
agent's client in it.

- **Owners are never changed from here.** A target holding the owner role, the
  owner or a co-owner, is refused in words that name the app: making or stepping
  down a co-owner and handing over ask the owner's email code
  ([co-owners](../identity-and-access/co-owners.md)), which a text cannot give.
- **A remove is read back first** (Billy's privacy review for Sayo, 2026-12-06).
  `remove` without `confirm` removes nobody: it answers the one line the agent says
  back to the owner (the member by name and @handle, and the workspace) and a confirm
  code bound to the person, the workspace, that member and the hour. Only a second
  call with that code, after the owner confirms in the same chat, removes them, and
  it names the member the list showed, never the string the call carried.
- **Email addresses only when asked** (the same review). `list` shows names, @handles
  and roles; emails come back only with `emails: true`, for an owner who asked, and a
  group chat is refused outright.
- **set_role and cancel_invite are not held.** No email is sent, and each is undone
  the way it was made; the step that cannot be taken back, the invitation email, is
  still `invite` and still held.
- **A group chat is refused, and a change on an untrusted turn is refused**
  (`tools/members.js`): the list carries members' email addresses, and injected
  words must not take someone out. `list` still answers on an untrusted turn.
- A removed person's AI clients lose the workspace on their next call, because
  every token re-reads membership (`workspaces.ts`, `removeMember`).

Simplifying it to let the agent change an owner's role would skip the email code
that keeps a phone alone from giving a workspace away;
`apps/convex/__tests__/controlPlane/workspaceMembers.test.ts` ("owners and
co-owners stay in the app") fails.

## An owner manages a shared workspace's people groups (Agent parity, 2026-12-06)

The groups a folder or note rule names (`@crew-leads`) were made and changed only in
the app. `manage` action `members` now also takes op `groups` (list them and who each
names), `make_group` (`group`: the label), `group_add` and `group_remove` (`group`,
`who`), and `delete_group` (`group`), on the same route, cleared the same way: a
shared workspace, by its owner, as the app allows (`functions/groups.ts` is
owner-only both ways, because a group is an access control). The route runs the
app's own handlers as the person (`createGroupAs`, `addGroupMemberAs`,
`removeGroupMemberAs`, `deleteGroupAs`), which now write an audit row on every path,
naming the agent's client when one acted.

- **Only workspace members are named.** `group_add` refuses anyone not already in
  the workspace, in words that say to invite them first; the app's handler refuses
  them too.
- **No email address comes back.** `groups` lists names, @handles and whether each
  person is still in the workspace.
- **A delete is read back first**, as a member's remove is: `delete_group` without
  `confirm` deletes nothing and answers the line to say back (the group, how many it
  names, and that what was shared with it goes back to its owners) and a code bound
  to the person, the workspace, that group and the hour.
- **A group chat is refused, and so is a change on an untrusted turn**; `groups`
  still answers on an untrusted turn.
- **An add says what it opened** (Billy's privacy yes, 2026-12-06, mail thread
  t_x961 in `@supa` `areas/product/mail/billy.md`): an add widens access at once and a
  remove can't un-show what was opened, so `group_add` answers the person, the group
  and how many folders and notes are shared with it (`nodeAccess` rows naming the
  group, each counted once), for Tex to tell the owner. `groups` and the delete
  read-back carry the same count.
- **A name is never guessed.** `who` matches an exact @handle or email; when the
  owner's name for someone fits more than one member, the agent asks which one.
- **Every change is on the workspace's audit trail**, with who asked, the agent's
  client and when, the app's presses included.
- **No new Convex function.** The groups already live in Convex, and nothing new goes
  there outside sign-in, so the ops ride the members route's existing
  `gatewayMembers.list` (`what: "groups"`) and `gatewayMembers.change`, with the work
  in `lib/workspaces/groupOps.ts`.

Simplifying `group_add` to take any account would let an agent hand a folder to a
stranger without an invitation; the route's test "the owner names members by
@handle or email ... only workspace members" fails.

## Tests

- `apps/convex/__tests__/controlPlane/workspaceSetup.test.ts`: a grant without
  `context:write` sets nothing up; one tenant cannot create, check, lay out or
  connect through another's workspace; the creator is the grant's person; the
  app's name rules and reserved words hold; an editor cannot choose a layout;
  Google only for a personal workspace's owner, as a page. Sabotage recorded
  in its header.
- `apps/convex/__tests__/controlPlane/workspaceInvite.test.ts` and
  `apps/mcp/test/workspaceInvite.test.mjs`: invites, above.
- `apps/convex/__tests__/controlPlane/workspaceInvitationsAnswer.test.ts`,
  `apps/mcp/test/workspaceJoin.test.mjs` and
  `apps/mobile/__tests__/invitationOffer.test.ts`: answering an invitation,
  above, and that no offer names a person.
- `apps/mcp/test/workspaceSetup.test.mjs`: the actions translate, reach the
  addressed workspace, and a read-only connection never reaches the control
  plane; a layout or a connect is never held, and a real create is held for
  the person's yes.
- `apps/mobile/__tests__/workspaceCreate.test.ts`: an agent's layout is the
  picker's preset, row for row.
- `apps/mobile/__tests__/checkoutReturn.test.ts`: the Connected apps link
  (`integrationsSettingsPath`, `@context/shared`) is the console's own
  `settingsHref(slug, "integrations")`.
