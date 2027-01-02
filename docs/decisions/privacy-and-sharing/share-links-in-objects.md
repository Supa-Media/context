# Privacy and sharing: a workspace's share links live in its own object

### A workspace's object owns its share links, and nothing keeps a token

*2027-01-02, for SUPA-93: nothing but sign-in stays in Convex, and each fact has
one owner.* What a link may open does not change; where it is kept does. The
object side is built first and answers nobody: the gateway's routes, the app's
screens and the carry come after it.

**What the object holds** (`apps/mcp/src/workspaceStore/shareLinks.js`): one row
a live link, with who it is for, the note's id, its title and card, its short
name, and how many answers a form's link has taken. A link taken back is
deleted, so a revoke is one delete and the next open finds nothing. A link made
again is a new share with a new token, and starts afresh: its short name, and
whether and how many answers it takes, are chosen again.

**No token is kept anywhere.** The object has only hashes. The Share dialog
still lets an owner copy a link again, so the gateway works the token out from
the share's id with a key only it has (`shareLinkToken` in `shareTokens.js`).
A link Convex minted cannot be worked out, so its hash is kept beside the new
one: both open the same share and both end with it, and copying an old share's
link gives the new one.

**Finding the object.** A new link names its workspace, which is a place to
look and never proof. An old one is found through a small object named by its
hash (`shareIndex.js`), written before the carry says it is done.

**Carried once.** A second carry changes nothing, so a link taken back in the
object never returns from Convex's copy. Until then the object says it holds
nothing yet, rather than that there is none. Convex holds some rows this table
cannot: two live links with one short name (the first sent keeps it, so they are
sent oldest row first, the order Convex opened them in), links past
their end (left out), and links that never learned their note's id. Those are
found at the path the sender followed the note to; one that names no row
here, its note gone or a folder known only by the notes in it, is kept for its
owner to see and end, opens nothing, and is counted (`lost`): look at that count
before the routes switch. Convex must refuse every change
to a workspace's links, a form's answer among them, before it sends them, or one
taken back meanwhile would open here for good.

**What an open checks, every time** (`shareLinkOpens.js`): the link is live;
whoever made it is still an owner; the notes are here and not on their owner's
computer; the reader is who it is for; and the path is open to the team by the
live rows, with no granted names. So a folder link narrows as it did, and a private folder is still the way to
the team's notes inside it. The one
wider read is the note itself for the one person it was shared with by name
(decided by the owner, 2026-10-14). Every refusal is the same answer.

**A handle or an address given up.** Convex ends every link addressed to one as
an account lets go of it, so whoever takes it next inherits none. The object
cannot hear of that, and must not have to: accounts are Convex's. So the reader
comes with when each of their names was last given up by somebody else
(`freedAt`), and a link addressed to it from before then opens for nobody.
Sharing with them again replaces it. The routes do not switch until Convex keeps that time and the gateway sends it. Every
part of a reader is said, or the open is refused, and a store reviewer's account
comes with `named: false`.

**What a typed address learns.** A card by path answers only for the team's own
link, to something the team can read now, and never for a name the product writes
into every workspace (`packages/shared/src/productPaths.cjs`, one list for this,
the edge router and Convex).

**Who may change one.** An owner, judged by the object's own members. The
control plane's door reaches none of it.

**What a simplification costs.** Keeping the token, to save working it out,
makes a copy of the object a copy of every open link. Following the path
instead of the id hands a link to whatever note is put at the old place.

**The checks.** `apps/mcp/test/shareTokensInObjects.test.mjs`.
