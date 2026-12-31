# Privacy and sharing — the share dialog edits a row's list

### The share dialog writes a list and its base together, and a domain is never a grantee (2026-10-17)

Where rows are the truth, the share dialog shows one row's list (its own, or the
nearest folder's it follows) and edits it: people, groups and emails, each with
**Can view** or **Can edit** (Dev2's boards 1 to 4, 2026-10-16). The read is
`nodesAccessObjects.shareListNow`, owner-only; the write is the gateway's
`POST /files/visibility`, a list with its `base`, taken in the workspace's object
(Convex's own list and tier functions were deleted, 2026-12-31), so the list and what the rest of the workspace gets change in one write.

**Why the base travels with the list.** `rowAccess.ts` reads a row that has a
list and no base of its own as private, failing closed. So naming one person on
a note that follows a team folder, as a list alone, would shut every other
member out without anyone choosing that. The dialog always writes the base the
note already reads as (`grants.ts`, `baseFor`); a simplification that sends the
list alone fails "adding a member with edit writes the whole list" in
`apps/mobile/__tests__/shareGrantsDialog.test.ts`.

**The general access control keeps the list.** A tier change used to reset a
note to inherit when the chosen tier matched its folder, and inherit clears the
list, so letting the workspace in removed everyone named on the note. A listed
note now keeps its own base (`apps/mcp/src/workspaceStore/accessWrite.js`).

**Grantees by id.** A list write takes a `userId` for a member, or for someone a
list in this workspace already names, so the dialog can send back the list it
shows. Anyone else is named by email; a stranger's id gets the same
`GRANTEE_NOT_FOUND` as a malformed one.

**A domain is not a grantee.** Non-negotiable 5: every grantee is a person or an
email awaiting one. Typing a domain offers "Everyone at …" only when the
workspace lets that domain join (Settings, Sharing), and picking it lets the
workspace in (team), since everyone there becomes a member when they sign in.
A domain that is not set to join is shown with where to turn it on, and nothing
can be pressed.

**Folders.** A note that follows a folder shows the folder's list read-only and
offers "Give this note its own list", which copies it; "Go back to sharing like
the folder" sends `base: "inherit"` with an empty list (a list with inherit is
refused, so nothing is left as a hidden grant).

### Copy link waits for a public link that is still being made (Dev, 2026-12-26)

"Create link" is one or two server calls, and Copy link is back beside it at once. Pressed in between, it saw no
public link and copied the workspace link, so whoever got it met a sign-in page. Copy link now waits for the press
(`publications.ts`) and copies the public link. When that link is refused it copies nothing and says so in the
dialog, because quietly handing over the other kind of link is the same mistake. A press taken back is forgotten, so
Copy link never publishes a note again on its own. `copyLinkWhilePublishing.test.ts` holds each part.

### A public link opens one note (Dev, 2026-12-26)

A link to a note that anyone can open serves that note and nothing else. It used to serve the notes it links to as
well, and the page drew them in a file tree. The list came from the note's text, so a stranger was shown the names
and folders of linked notes, private ones included, though those would not open.

- `readSharedNote` answers a public note link with no `links`, refuses a linked note like any other miss, and names
  the note by its file name with no folder. Someone who can edit the note still gets its path, to be sent to it.
- The page has no file tree, tabs, search, path, ‹ or ••• (`VisitorActions.oneNote`), and a link to a note is drawn as
  plain words (`NoteLinkContext.closed`). Web links still open. The words of a link stay as the author wrote them.
- This holds for links already sent, since the reach is worked out on each read.
- A public link to a folder still shows what is in it, and a share with a person or the members still reaches one hop.

`shareAnyone.test.ts`, `shareImages.test.ts` and `noteLinksClosed.test.ts` hold it.
