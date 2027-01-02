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
row no link could be (left where it was, and counted), and links that never
learned their note's id. Those are found at the path the sender followed the
note to; one that names no row here, its note gone or a folder known only by the
notes in it, is kept for its owner to see and end, opens nothing, and is counted
(`lost`). Nothing gives the object its links yet, so until that is wired it
answers that it cannot say.

**What a link opens, every time** (`shareLinkOpens.js`): first the link is live,
whoever made it is still an owner, and the notes are here and not on their
owner's computer. Then there are three kinds, and one of them gives out text:

- *For anyone*: the note, or the folder's list, judged by the live rows at
  `team` with no granted names. A folder link narrows as it did, and a private
  folder is still the way to the team's notes inside it. It leaves out the
  comments, never opens a locked note, and tells a stranger the file's name and
  not its folder.
- *For the team*: where the note is, for a member whose own rules show it. They
  are sent to it in their workspace.
- *Once made for one person*: which note, for somebody signed in. Whether it
  opens for them is the note's own list of people.

Every refusal is the same answer.

**One list of people.** Sharing with somebody has put them on the note's own
list since 2026-10, and the links made for one person before that were a second
list. The carry puts each of those people on the note's list, to view it, where
their link would still have opened, and the link stays only as the way there. So
the object keeps no handle and no address, and never has to hear that one changed
hands: the list names an account. Nobody is taken off or given less, and nobody
is told, since nothing they can open changed. One that could not be listed is
counted (`named` less `listed`): look at that count after the switch.

**What a typed address learns.** A card by path answers only for the team's own
link, to something the team can read now, and never for a name the product writes
into every workspace (`packages/shared/src/productPaths.cjs`, one list for this,
the edge router and Convex). What a folder's card names is read as it is asked
for, so a note held back since is not on it.

**Who may change one.** An owner, judged by the object's own members. The
control plane's door reaches none of it. A public link is made only over what
the team already sees, and over a folder only by a caller who said so.

**What a simplification costs.** Keeping the token, to save working it out,
makes a copy of the object a copy of every open link. Following the path
instead of the id hands a link to whatever note is put at the old place. Reading
a note out through a team link makes a second set of rules for one note.

**The checks.** `apps/mcp/test/shareTokensInObjects.test.mjs`.
