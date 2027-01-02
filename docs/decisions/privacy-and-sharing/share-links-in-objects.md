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
again is a new share with a new token.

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
none, rather than that there are none.

**What an open checks, every time** (`shareLinkOpens.js`): the link is live;
whoever made it is still an owner; the notes are here and not on their owner's
computer; the reader is who it is for; and the path is open to the team by the
live rows, with no granted names. So a folder link narrows as it did. The one
wider read is the note itself for the one person it was shared with by name
(decided by the owner, 2026-10-14). Every refusal is the same answer.

**Who may change one.** An owner, judged by the object's own members. The
control plane's door reaches none of it.

**What a simplification costs.** Keeping the token, to save working it out,
makes a copy of the object a copy of every open link. Following the path
instead of the id hands a link to whatever note is put at the old place.

**The checks.** `apps/mcp/test/shareTokensInObjects.test.mjs`.
