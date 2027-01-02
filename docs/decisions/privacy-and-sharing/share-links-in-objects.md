# Privacy and sharing: a workspace's share links live in its own object

### A workspace's object owns its share links, and nothing keeps a token

*2027-01-02, for SUPA-93: nothing but sign-in stays in Convex, and each fact has
one owner.* What a link may open does not change; where it is kept does. The
app's screens, the edge, an agent's link tools, a form's answers, websites and
a page's cover all ask the object. Convex hands a workspace's links over the
first time its object is asked about one (`functions/lib/shares/handOver.ts`),
and after that makes none there. Its older functions stay a few days, for an app
tab opened before the move, and then go.

**What the object holds** (`apps/mcp/src/workspaceStore/shareLinks.js`): one row
a live link, with who it is for, the note's id, its title and card, its short
name, and how many answers a form's link has taken. A link taken back is
deleted, so a revoke is one delete and the next open finds nothing. A link made
again is a new share with a new token, and starts afresh: its short name, and
whether and how many answers it takes, are chosen again.

**No token is kept anywhere.** The object has only hashes. The Share dialog
still lets an owner copy a link again, so the object works the token out from
the share's id with a key no row holds (`shareLinkToken` in `shareTokens.js`).
A link Convex minted cannot be worked out, so its hash is kept beside the new
one: both open the same share and both end with it, and copying an old share's
link gives the new one.

**Finding the object.** A new link names its workspace, which is a place to
look and never proof. An old one is found through a small object named by its
hash (`shareIndex.js`), written before the carry says it is done.

**Carried once** (`shareCarry.js`). The object asks the control plane for its
links the first time anybody asks it about one, and the control plane ends them
in the same step it gives them, so no link is ever live in two places. An answer
lost on the way is given again. A second carry changes nothing, so a link taken
back in the object never returns. Convex holds some rows this table cannot: two
live links with one short name (the first sent keeps it, so they are sent oldest
row first, the order Convex opened them in), links past their end (left out), a
row no link could be (not kept, and counted; Convex's rows are not deleted), and links that never
learned their note's id. Those are found at the path the sender followed the
note to; one that names no row here, its note gone or a folder known only by the
notes in it, is kept for its owner to see and end, opens nothing, and is counted
(`lost`). The object asks only while its notes are here and it has the key to
make tokens with, since asking ends the links in Convex. Until Convex answers
that ask, the object says that it cannot say.

**What a link opens, every time** (`shareLinkOpens.js`): first the link is live,
whoever made it is still an owner, and the notes are here and not on their
owner's computer. Then it depends who it is for:

- *For anyone*: the note, or the folder's list, judged by the live rows at
  `team` with no granted names. A folder link narrows as it did, and a private
  folder is still the way to the team's notes inside it. It leaves out the
  comments, never opens a locked note, and tells a stranger the file's name and
  not its folder.
- *For the team*: where the note is, for a member whose own rules show it. They
  are sent to it in their workspace.
- *Once made for one person*: the note itself, for that person and wherever it is
  kept, and nothing for anybody else, an owner included (decided by the owner,
  2026-10-14). Never one in a sealed folder, nor a locked one, nor the notes it
  links to: sharing with somebody now gives the one note, and so do these. Nobody
  makes another: sharing with somebody has put them on the
  note's own list of people since 2026-10.

Every refusal is the same answer.

**Who asks** (`apps/mcp/src/http/shareLinks.js`). The app's page and the edge
ask the gateway, with no sign-in or with the app's own: no other client's
sign-in opens a link as somebody. The gateway finds the workspace, by the token
or by asking Convex whose a handle or an older token is, and the object judges.
What it refuses is one answer (no view, no title, a 404), and a 503 is kept for
when nothing could say, so an outage never reads as a link that is gone. A card
asked for by an address anybody could guess gets no 503 once its workspace was
found, which would say the handle is somebody's; an open by a short name does,
so that its reader can try again. A token naming a workspace that never held a link is no link: none was ever made
there. A picture is read only after the link opened a note that shows it.

**What the app shows.** An owner's list comes over the live socket
(`useWorkspaceLinks.ts`), and there is no other copy of it, so when it cannot be
read the screen says so. It is never drawn as "no links": closing a note whose
public link is not listed would say the link had ended. A reader's page asks the
gateway (`openLink.ts`). An answer of nothing is a sign-in for somebody signed
out, as the link may be their team's, and "not available" for somebody signed
in; when nothing could say, the page offers another try.

**A form's answer** is still taken by Convex (`functions/collect.ts`), which
checks the visitor is a person and then has the object take one place on the
link (`ws.sharelinks.take`) before anything is written, so the ceiling is counted
in one place. A link that takes none and a workspace that cannot be written to
answer alike.

**@shared** lists the links once made for somebody from Convex's ended rows,
as it lists what else was shared with them; the object tells Convex when one
ends, and each open is the object's to judge.

**Who a person's link is for is an account.** Convex kept the handle or address
the owner typed, and ended the link when an account let go of it. An account id
never passes to somebody else, so the carry keeps that: whoever the link opened
for when it came here. An address nobody has an account with stays an address,
for the first account that opens the link with it, and is that account's from then
on. (An address confirmed and given up before the link was ever opened is the
next holder's: Convex ended those when an account was deleted, and the object is
not told.) A link that opened for nobody then (a
handle nobody has claimed, one that changed hands, somebody who blocked its
maker) opens for nobody here and is counted (`nobody`). A block made after that
does not close one of these links; the reader still has to follow it themselves.

These people are not put on the note's own list instead, which was tried: a list
on a note that only follows its folder closes it to the team, and ending the
link would no longer have taken the note back.

**What a typed address learns.** A card by path answers only for the team's own
link, to something the team can read now, and never for a name the product writes
into every workspace (`packages/shared/src/productPaths.cjs`, one list for this,
the edge router and Convex). What a folder's card names is read as it is asked
for, so a note held back since is not on it.

**Who may change one.** An owner, judged by the object's own members, over the
app's live socket (`accessTopics.js` `share_links`), where every owner looking
sees the change at once. The control plane is told what was done and by whom,
for the workspace's history, and never a token; a line it could not be given is
logged, and the change stands. The control plane's door reaches none of it. A public link is made only over what
the team already sees, and over a folder only by a caller who said so.

**What a simplification costs.** Keeping the token, to save working it out,
makes a copy of the object a copy of every open link. Following the path
instead of the id hands a link to whatever note is put at the old place. Reading
a note out through a team link makes a second set of rules for one note.

**The checks.** `apps/mcp/test/shareTokensInObjects.test.mjs` for the object,
`shareLinksDoor.test.mjs` and `linkCalls.test.mjs` beside it for the gateway,
`apps/convex/__tests__/shareLinksHandedOver.test.ts` for the hand-over, and
`apps/mobile/__tests__/openLink.test.ts` and `workspaceLinks.test.ts` for the
app.
