# Privacy and sharing — link previews and audience

### Link previews reveal nothing about a context

A crawler is unauthenticated, and Context has no public tier. Every
name-bearing path renders one frozen object — same title, description and
image, canonical pointing at the root rather than the requested URL. Nine
variants are asserted equal by whole response body.

A "nicer" preview showing an owner or a note count would hand anyone in a Slack
channel an existence oracle for usernames, undoing what the control plane's
byte-identical errors exist for.

### Each kind of link has its own card, picked by its address alone

Every link but Slack's and Gmail's used to show one product picture. Dev asked
for a card per kind of link, and for more previews with no picture (2026-12-22).

- A link that asks for something shows a drawing: connecting an app, a workspace
  invite, a vault link, a Tex page, a group's page, approving a computer. The
  drawings carry no words, because Messages prints the title under them.
- A link that only opens something shows its title and no picture: the console,
  its settings, signing in, a titled note with no card, and every address that
  names nothing. Only the homepage shows the product picture.

The rule above still holds. The card comes from the address's **shape**
(`infra/router/src/preview/linkCards.ts`): the token, handle or group words are
matched and never used, so a live invite, a spent one and a guess are byte for
byte the same. The only part of a query read is a console link's `settings`,
which picks between constants. An app without a logo here says "Connect an app
to Tex", so a made-up app name reads the same as a real one. A dead share link
is still the generic card exactly. `linkCards.test.ts` holds all of it.

### A share link's preview may carry a title; nothing else's may

`Link previews reveal nothing about a context`, above, is unchanged for every
path it was written about, and its nine-variant byte-equality test still passes.
This is a second rule beside it, not a hole in it, and the difference is one
word: **guessable**.

`/@seyi` is guessable, so a nicer card there is an existence oracle for
usernames — which is what the control plane's byte-identical errors exist to
deny. A share link is `/s/<64 hex>`: 32 bytes from `crypto.getRandomValues` the
owner deliberately handed to one person. The premise the frozen card protects —
"the requester may not have been meant to have this URL" — does not hold, and
the product need it was blocking is real. A link that unfurls as bare branding
does not get clicked, and a share nobody opens is a share that did not happen.

The cost is real too, was accepted deliberately by the owner, and should not be
rediscovered as a bug: **anyone holding the URL learns the title without signing
in** — everyone in the channel it was pasted into, everyone on the forwarded
thread, the corporate link scanner. Content still needs authentication and a
live grant.

Five things carry it, and each fails a test if removed:

- **The title is never read from the note.** It is owner-chosen or derived from
  the filename (`packages/shared/src/shareTitle.cjs`). A title taken from the body
  would mean an anonymous crawler triggering a GET against the *customer's*
  bucket on every unfurl, and would put note content in the control plane, which
  non-negotiable #1 forbids. A path is metadata; this is derived from one.
  `sharePreview.test.ts` proves a preview resolves with no storage connected at
  all, so this cannot regress quietly.
- **Every absence is one absence.** Unknown token, revoked, expired, title
  switched off, title that normalised to nothing — all `{ title: null }`, and
  `previewForShare(null)` renders GENERIC_PREVIEW byte for byte. That is what
  keeps revocation invisible: a crawler cannot tell a share that was taken back
  from one that never existed.
- **The shape is checked at the edge, before any lookup.** `shareTokenFrom`
  accepts 64 lowercase hex characters and nothing else, so `/s/<garbage>` never
  reaches the control plane and the obvious probe never gets a round trip to
  time.
- **One field, bounded twice.** The route returns `title` alone; the bound is
  applied in the control plane *and* again in the router, because an edge that
  trusts its upstream to have been careful has no bound at all.
- **`noindex` survives.** `X-Robots-Tag` on the response and the meta tag in the
  body. A card with a title is still not search-engine material.

**A published card cannot be taken back, and an earlier version of this section
implied otherwise.** It said revoking "makes the card frozen again", which is
true only of *future* crawls. What was verified afterwards: Discord and WhatsApp
copy the image onto their own CDNs, so a 404 at our origin leaves their copy
intact; iMessage bakes `LPLinkMetadata` into the sent message client-side with
no re-fetch path and no cache to bust; Facebook states outright that "images are
cached based on the URL and won't be updated unless the URL changes"; X caches
for seven days.

So the honest rule is: **treat anything that reaches a card as permanently
public.** Revocation is enforced at the destination page, where it works
immediately and completely; it is not, and cannot be, enforced on a card that
has already been unfurled somewhere. That is a reason to keep the card's
contents minimal — a title and nothing else — rather than a reason not to have
one.

`POST /share/preview` is therefore a route in `http.ts` that requires no secret.
`UNAUTHENTICATED_HTTP_ROUTES` in `__tests__/structure.test.ts` enumerates them,
pins the list by name and order, and asserts the handler returns nothing but the
title. It held exactly one when this section was written and holds three now;
each entry needed the whole argument above made again, on its own terms, and a
fourth still does.

**The third entry is the only one whose argument is guessable, and that costs it
the folder.** `shareNotePreview` answers `/@name/<path>` — an address anybody
can type — so the guessability hinge does not do for it what it does for
`/s/<64 hex>`. What keeps it inside the rule is that it answers only for a path
the owner explicitly team-linked, which bounds the probe to the set they already
chose to publish. That bound is only as good as the space being probed, and
**the product writes a lot of that space itself.** `scaffoldFiles` lays down
`privacy.md`, `index.md` and an `about.md` in each of the five PARA folders (older workspaces have a `README.md` there), the
five folder names are documented in this file, and the connected-client house
rules put a `todo.md` at the root. So a fresh workspace arrives with roughly a dozen
addresses anybody can guess without knowing a thing about its owner, and a
handful of guesses per handle is an exhaustible space.

Every one of those is refused and unfurls as the generic card. A name the
**owner** chose is not guessable and may carry a title, which is the whole
feature. `createTeamShare` still takes any of them and the link still works —
describing one to an anonymous crawler is the separate question.

**And it is no longer only what a fresh workspace arrives with.** The gateway names
folders *after* creation: where `save_context` files a session
(`4-archive/chat-history` or `0-inbox/sessions`, chosen by whether the manifest
declares a `4-archive` rule), and where a capture with an `external_id` lands —
`0-inbox/<slug of its source>`, which is ours for the hook's three client ids,
for `POST /inbox`'s default, for the Granola webhook, and for the fallback
`safeSlug` uses when a source has no Latin alphanumerics at all. Plus the one
path the single-tenant calendar cron hardcodes. Every one of those was
previewable at some point, each found after a fix that read as complete.

Three residuals are named rather than argued away. The platform folder beneath a
session folder (`<folder>/<platform>`) is ours too, and is **not** refused: the
segment is caller-supplied and the set unbounded, so it cannot be enumerated,
and `save_context` takes a `destination` that puts it under owner-chosen names
anyway. The guards that tie the list to its writers read one input each — the
hook roster, not the `hook:` prefix; one literal `store.put` form, not a
template literal — so a *computed* new path is caught by nothing. And
`0-inbox/inbox`, `0-inbox/granola` and `0-inbox/capture` have no writer-driven
check at all; they are pinned only by the router mirror, which reports that the
two copies disagree and never that both are short.

An earlier version of this paragraph said the space was "five" and that "a note
filename is not" guessable. Both were wrong, and wrong in the way this file
warns about: counted once, for folders, and never recounted when the rule was
written down as a general one. `isProductMandatedPath` is the list, and its test
drives `scaffoldFiles` rather than restating it, so a new scaffolded file cannot
quietly become a new guess. `infra/router/src/preview.ts` keeps a second copy
because it is a separate deployment and cannot import the first; a test reads
that file and asserts the two agree, rather than a comment saying they do.

One entry is not on the product's own authority and is labelled that way.
`todo.md` is a name the owner chose — `apps/mcp/src/index.js` deliberately
removed the `todo.md` and agent-ledger conventions from the server instructions
as "one customer's house rules" — and it is refused on the weaker ground that it
is a guess anybody would make. That argument is unbounded (`notes.md`,
`journal.md`), so the list stops at one entry and the residual is stated rather
than papered over: a generic filename the owner picked is still previewable.
The `custom` scaffold template is out of scope for the same reason in reverse —
its folder names are the owner's, so nothing about them is guessable.

The rule is enforced in `previewForNote` (the control plane, where it counts)
and restated in `infra/router/src/preview.ts` (which only saves the round trip).
Two copies of a rule are held here the way two copies are always held: by
running both against the same shapes, not by trusting the comment between them.

### A team link's clean address answers like its old one

Copy link writes a team link and hands out the console address. Since clean
URLs went on (SUPA-233, 2026-12-19) that is `/console/seyi/projects/plan.md`,
and the router knew only `/console/@seyi?note=projects/plan.md`, so every note
copied after that unfurled as "Open in Context" (Dev, 2026-12-24).

- **Same rule, second spelling.** `consoleNoteFrom` reads both and refuses the
  same paths; the control plane still answers only for a live team link whose
  title is on. Every other note, and a handle nobody holds, is the console's
  frozen card byte for byte.
- **The address may not be the stored name** (`My Plan.md` is `my-plan.md`), so
  `teamShareAtCleanPath` matches it against the workspace's own live team links
  and nothing else. Two linked notes with one clean name show neither.

`shareLinks.test.ts`, `worker.test.ts` and `teamShare/shareLifecycle.test.ts`
hold it.

### A folder link may also name two or three things inside it

The section above is unchanged, including the sentence that costs
`shareNotePreview` the folder: a name the product wrote is refused, contents and
all. This is a third rule beside it, and it is about a different field.

`/console/@seyi?note=1-projects/transition` unfurled with one word — the
folder's own name — and a card that says one word is barely better than the bare
branding it replaced. A folder link now carries a folder mark and up to three of
the **team-visible** notes and subfolders inside it. That is the most sensitive
string this product publishes: the names of somebody's notes, to an anonymous
crawler, at an address anybody can type. Seven things hold it, and each fails a
test if removed.

- **Only a folder the owner explicitly team-linked carries anything.** This is
  not a new bound, it is the one `previewForNote` already ran on: a live
  `members` row is required, so a folder nobody linked is byte-identical to one
  that does not exist. Pressing Copy link is what writes the row.
- **The names come from the privacy engine, not from a predicate written here.**
  `snapshotChildren` calls `listFolder` at **`team`** scope — the same engine
  the console and the gateway read through — so `canSee` and
  `folderVisibleAtScope` have dropped every private note and every private
  subfolder before `previewChildrenFrom` is called at all. A second filter would
  be a second place for a visibility bug, which is the rule the two search
  dialects already follow. Sabotage that one word to `private` and the wiring
  test fails; the derivation tests do not, because they name the scope
  themselves, and that gap is why the wiring test drives a real bucket end to
  end.
- **Nothing counts what was dropped.** Three names and no `+N more`. A total
  over the *visible* set is safe; a total over the folder is an existence oracle
  by subtraction — exactly what the console's note census is owner-only to
  prevent, and what search computes its own totals from the visible list to
  avoid. The temptation here is obvious and the answer is no: if a count is ever
  wanted it comes from the same filtered array the names come from and from
  nowhere else.
- **An unfurl still reads no bucket.** The listing is taken once, when the owner
  makes or refreshes the link, and stored on the row beside the title.
  `previewForNote` is a `query` and therefore *cannot* reach storage, which is
  the structural version of the argument `lib/shareTitle.ts` makes for the
  title: a crawler is anonymous, uncontrolled and endlessly retrying, and making
  one spend a request against the customer's own bucket on their quota is not a
  cost they agreed to. `sharePreview.test.ts` proves a preview resolves with no
  storage connected at all, so this cannot regress quietly.
- **It is a listing and never a body.** Keys are metadata the way a path is;
  note content in the control plane is what non-negotiable #1 forbids.
- **Every absence is one absence.** Unknown, revoked, expired, title switched
  off, never linked, a note, an empty folder, and a folder whose contents are
  all private are the same `{ title: null, cardToken: null, children: [] }`, and
  `previewForNote(null, null, [...])` at the edge renders GENERIC_PREVIEW byte
  for byte. Contents arriving without a title publish nothing: the title is what
  licenses a card to say anything, and that is the shape a compromised or
  newer-than-this-deployment upstream would take.
- **Bounded three times, and `noindex` survives.** Bounded where the list is
  written, again where the row is read, and again at the edge — because an edge
  that trusts its upstream to have been careful has no bound at all. A filename
  is a key out of a bucket we do not own (Obsidian, rclone and the provider's
  console all write keys directly), so control characters are stripped where the
  value is taken rather than escaped where it is read: `escapeHtml` handles `<`
  correctly and has nothing to escape a newline in an `og:description` *to*.

**What this costs, stated rather than left to be rediscovered.** The contents
are frozen at link time exactly as the title is, so a child that was `team` when
the owner pressed Copy link stays on the card after they make it private.
Re-linking re-takes the snapshot and revoking takes the card back — for *future*
crawls only, because a card already unfurled cannot be retracted at all. Live
re-checking would mean an anonymous crawler triggering a LIST against the
customer's bucket on every unfurl, which is the cost the previous point refuses;
that trade was made in that direction deliberately.

**And the half of what was asked that was not built.** The link that started
this was `/console/@seyi?note=3-resources`, and `3-resources` still unfurls as
the generic card, contents and all. It is one of the five names `applyStructure`
writes into every workspace this product creates, so `isProductMandatedPath` refuses
it — and the argument for that refusal gets *stronger* here rather than weaker.
Naming what is inside a guessable address turns a handful of guesses per handle
into a listing of somebody's notes, which is a categorically worse leak than the
existence bit the refusal was written for. A folder the **owner** named is not
guessable and carries its contents, which is the whole feature; the fix for the
link he actually pasted is to link a folder he named, not to relax the list.
Relaxing it "just for the title, not the contents" is the compromise to expect
and it is worse than either end: it re-opens the oracle the list closes and
delivers a card that says one word.

`UNAUTHENTICATED_HTTP_ROUTES` is **still three**. The contents are a field on
the route that already answers this address rather than a fourth route, so the
argument that had to be made three times has not had to be made a fourth — and
`structure.test.ts` now reads that handler back and pins its three fields by
name, refusing a spread, because the failure to expect on an unauthenticated
route is a field added upstream arriving here by a spread nobody looked at.

One implementation detail is load-bearing enough to name. The card image's key
is a hash of **everything drawn on it** (`cardSignature`), not of the title
alone, in the control plane's copy and the router's mirror alike — otherwise a
re-linked folder keeps serving a picture of the contents it used to have, since
the Workers cache is per-datacenter and a changed URL is the only invalidation
there is. An empty child list hashes *exactly* as the bare title did, so no
existing note share renames its card and re-publishes an identical picture. The
two copies are held the way two copies are always held here: by running both
against the same shapes.

### An unlisted share is the third audience, and it is one row rather than a tier

Asked for by the owner (2026-09-01) with the cost stated in front of them, and
recorded here because the shape of the answer matters more than the feature.

The ask was "three scopes: private, team and public". The thing that was
actually built is a fourth `recipientKind` on the share row that already carried
`name`, `email` and `members` — `anyone`, meaning nobody is addressed and nobody
signs in. **Not a third value in `privacy.md`**, and that is the whole design:

- The manifest is the stable on-bucket format (#3) and the gateway fails
  **closed** on a rule it cannot parse. A third word in it makes every note in
  the bucket read private for anybody on an older deployment — a rollback that
  silently takes a customer's whole context away rather than one that loses a
  feature.
- `Scope` in both privacy engines stays two-valued, so an anonymous request
  never flows through `canSee` as a clearance. What licenses the read is a token
  lookup that resolves to one row over one path; the *visibility* question is
  still asked and answered at `team`.
- Everything the existing share model already proved carries over unchanged
  rather than being re-argued: owner-only to mint, revocable, capacity-capped,
  and re-derived from the live `privacy.md` on every read — so a note made
  private is absent through an unlisted link exactly as it is through a personal
  one, and there is nothing stored on the row that could disagree.

**What it genuinely costs, stated rather than left to be rediscovered.** An
anonymous reader has no name, so revocation stops *future* reads and cannot
retrieve a copy already taken — the same honesty the share card's own section
arrives at, one step further along, because this time it is the note's text and
not its title. The owner was told this before deciding, chose it, and the answer
to somebody proposing to "fix" it by adding an expiry or a view count is that
neither un-publishes anything.

Four things hold the line, and each fails a test if removed:

- **One uniform anonymous refusal.** `readSharedNote` reads the session rather
  than requiring it and lets `authorizeShareRead` decide whether an absent
  caller is enough — which it is for exactly one kind. So an invented token, a
  personal share, a members-only link and a revoked unlisted link are one
  `NOT_AUTHENTICATED`, and a holder cannot learn whether a link ever existed or
  has been taken back. Dropping the null-caller guard in `shareStillStands` does
  not compile, which is the strongest form this file asks for.
- **`openToAnyone` is reported, never inferred.** The viewer has to withdraw a
  note when a session drops *and* keep showing one that never needed a session,
  and deriving that from "is there a session now" gets one of the two wrong
  whichever way it is written. The first of those is a property this repo
  deliberately fixed once — `note` is component state and survives the auth flip
  — and the obvious version of this change would have quietly taken it back.
- **The creation-time check is a courtesy and is proved to be one.**
  `createLinkShare` is an action so it can refuse over a note the team cannot
  read, which matters here in a way it does not for a personal share: an
  unlisted link is pasted into a channel, and one that silently resolves to "not
  available" for everybody is indistinguishable, from the owner's side, from
  having published something. Sabotage it and only its own test fails.
- **The cycle is private → team → anyone → private.** Closing revokes the link
  *before* it narrows the manifest, because a failed revoke after a successful
  narrowing leaves a private note with a live public link on it; the sequence
  stops at the first failure; and a private note draws a padlock however many
  rows point at it, because a globe over a note nobody can open is the control
  lying in the one direction that matters.

  **This paragraph used to claim the control "cannot publish in one press", and
  that was only ever true of a private note.** Measured on the real functions:
  from `team`, one press runs `[{ openLink: true }]` — a note the whole team can
  already read goes to the internet in a single tap on an unlabelled 20pt
  target whose icon beforehand is an *open padlock*, which reads as "shared with
  my team". There is no confirmation, and the undo overshoots: `nextScope`
  from `anyone` is `private`, so recovering from a mis-tap also un-shares the
  note from the team. Whether to put a confirmation on the `team → anyone` step,
  or take `anyone` out of the lock cycle now that the unlisted link has its own
  control in `ShareDialog`, is an open product decision — but the sentence
  claiming it is already safe is not the answer, and a reassurance a reviewer
  would trust is worse than none.

The icon is a globe rather than a wider-open padlock. Shut and open are two
states of one object and read as *degrees* of the same thing, which is right for
"me" versus "my team" and wrong for "and now people I have never met".

**A link says what it points at, and the readable half is decoration.**
`/s/<64 hex>` says nothing, and a URL that says nothing is one people paste
without knowing what they are sending and open without knowing what they are
opening — so a link carries the note's name in front of its token, Notion's
shape: `/s/Chapter-transition-<64 hex>`. Four things about that:

- **The token is still the whole capability and the whole entropy.** Nothing
  looks the slug up, so a renamed note does not break a link already sent, and
  two links with different slugs are the same link when their tokens match.
- **It is read off the end**, with one hyphen in front of it, in both copies of
  the rule (`shareTokenFromSegment` in the app, `shareTokenFrom` in the router).
  Anchoring rather than searching is what keeps the parse unambiguous — a slug
  is whatever somebody called their note, so it can contain hex, and a search
  would let a title decide which token was looked up. The two copies are held
  the way two copies are always held here: `shareSegment.fixtures.json` is one
  corpus both suites run.
- **A bare 64-hex path stays valid**, because every link minted before this
  existed is that shape and they are live in other people's messages.
- **`titleInPreview: false` means no slug.** Switching the card's title off is
  the owner saying they do not want this note named to somebody who has not
  opened it, and the URL is seen by *more* people than the card is — it survives
  every forward. A slug there would undo the setting through a different door.

**The card image makes no claim about signing in**, because no words are drawn
on it (Dev, 2026-12-22;
[share cards](../app-and-console/share-cards-and-collab-room.md#a-share-card-is-drawn-on-paper-one-kind-of-paper-per-kind-of-link)).
If that ever changes with the audience, the audience **must** join
`cardSignature`, in the control plane's copy and the router's mirror both, or
every card already drawn keeps serving the old picture: a changed URL is the
only invalidation there is.

**And the card had to stop telling unlisted readers to sign in.** The
description read "Sign in to read it", which was true of every share there was
and is false of this one; a card that asks a stranger for an account they do not
need is the product being wrong on the first surface they see, in the way that
stops a link being opened at all. `previewTitleForToken` therefore returns
`openToAnyone` beside the title — the second field on an unauthenticated route,
and it had to earn that the way the third route did. It discloses nothing a
crawler could not learn by following the link it already holds, and it is
`false` for **every** absence, so an unknown, revoked, expired or title-less
share is one byte-identical *tuple* rather than one field that matches and one
that does not. The router defaults it to the sign-in wording, so an upstream
older or newer than the edge asks for a sign-in rather than promising access.

**A share page is read-only, structurally, and only one reader is offered a way
out.** The feature holds one Convex action and renders parsed markdown; no
mutation, no write hook, no file operation —
`apps/mobile/__tests__/shareReadOnly.test.ts` reads the files and says so, with
its own self-test, because "there is no Save button" is the kind of property
that stays true until somebody adds one to a page they were looking at anyway.
The exception is the person who *wrote* the note and opened their own link, for
whom the page is their own document behind glass: `editableInContext` names the
context, and it is decided by the server from the reader's own membership and
never by the client. `member` is deliberately not enough — the console is
read-only for that role too, so the button would lead to the same glass — and it
is resolved live, because a route offered on the strength of a role somebody
used to have is a button that leads to a refusal.

**A folder had no third position**, and that was a boundary rather than an
omission: `createLinkShare` ran the note-only `checkSharePath`, so what a folder
link would reach was a scope nobody had designed. It has been designed — see "A
folder link reaches a subtree" below — and the instruction that came with this
paragraph was followed rather than worked around: the path check was **not**
loosened. `checkSharePath` still refuses everything that is not a note, and a
folder goes through `checkFolderSharePath` on a kind the caller declares and the
bucket proves.

Two things a tidy-up would get wrong. The gateway's own copy no longer claims
"there is no anonymous or internet-public visibility", because that sentence
became false the day this landed and a server contract that says something false
is worse than one that says less; what it says instead is the narrower claim
that survived intact and is what a connected client actually needs — visibility
is private or team, and *nothing on that connection* can publish past the people
the owner named. And `noteUrl` still returns a `context://` URI: an unlisted
link now exists, but this connection is not told which notes have one, and
putting a real URL there would republish somebody's deliberate hand-off into
every search result.

### A link shows the pictures its note embeds, and no other object

Decided 2026-10-25, after Dev2 shared a note with pasted screenshots and the
link drew every one as "Not in this bucket". The share page now asks
`readSharedImage` (`apps/convex/functions/lib/shares/images.ts`) with the link,
the note on screen and the picture's leaf. The server reads that note through
`readSharedNoteHandler` unchanged, so every rule about what the link reaches
decides first, and then serves the picture only when the note's text embeds it
outside code (`publishedImageLeaves`, the rule a published page uses). A picture
in the store the note does not embed, one another note embeds, and one a note
names only inside code are the same refusal as a revoked link.

The simplification it refuses: letting a link read any `paste-….png` by leaf.
Leaves are content hashes, not secrets, and one copied out of one shared note
would open every other picture whose name leaked. `shareImages.test.ts` fails if
the embed check is dropped.
