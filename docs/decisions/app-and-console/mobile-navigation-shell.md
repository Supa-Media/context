# App and console — mobile navigation shell

### A folder page is a page, and a folder is acted on like a note

Two things a folder link exposed, once one could actually be followed.

**The folder's own listing was thrown away by the root's.** `select` fetches a
folder's listing when it does not have one — which is exactly what following a
team link to a folder does — and `useFileBrowser`'s per-context load finished by
*replacing* the whole listings map with `{ "": root }`. That request is started
first and can land second, because a folder's listing is the smaller one, so the
folder page sat on "Loading…" and nothing retried: the only way back was
expanding that folder in the side panel, which asks again. `takeRootListing`
merges instead. That is safe rather than lenient — forgetting the previous
context is done by the reset at the top of the same effect, before any request
goes out — and the wholesale replace is the tidy-up that reads as equivalent.

**And a folder drew its own pair of controls.** A "Share…" pill in the heading
and a full-width "Make this folder private" beneath it were the first two things
on a folder screen, offering the same two capabilities a *note* offers through a
different pair, in a different place. They are one pair now — a lock and a
share, in the frame's trailing group on a phone and in `BrowsePane`'s note head
on a pointer — and `FolderView` draws neither. What a share *means* still
differs by kind and that stays `ShareDialog`'s to say: `createShare` has no
folder form, so a folder gets the team link.

The lock draws the state a thing **is in** and its label names the state it
moves to, and the disagreement is deliberate: an unlabelled 20pt target can only
show what is true, while a label is read aloud before the press and is worth
more as a verb. Making them agree in either direction loses one of the two
facts. The visibility *sentence* stays on the folder page — it says what `team`
means for the notes inside, which is the one thing a padlock cannot.

### A folder's about note is its description

Object storage has no folders, so `createFolder` writes one key to give the
prefix something to be. That key is now an empty `about.md`, and a folder's
about note is the text drawn at the top of its page, not a row in its list.
Until 2026-10-08 the key was `README.md`, holding a "Folder placeholder."
sentence that the console hid. The owner decided (2026-10-08) that `about.md`,
`overview.md`, `index.md` and `README.md` all mean the same thing, that new
folders and new workspaces write `about.md`, and that a folder's description
is shown, never hidden.

**Only `about.md` is drawn atop the page** (decided by the owner,
2026-11-17). An `overview.md`, `index.md` or `README.md` in a folder still
holds the folder's properties (status, owner, priority: `frontNoteOf`), but
it is never the description and the page lists it as a row. A project's
`overview.md` is its main note, written by agents and opened by name;
drawing it as the description left a project holding only its overview
reading "This folder has nothing in it yet". With no `about.md`, a writer's
first description creates one beside the overview. Drawing an overview atop
the page again fails "an overview.md with no about.md is a row" in
`folderAbout.test.ts` and the overview case in `treeMarkers.test.ts`.

- **At the top of the page, not in the list.** The folder page draws the about
  note's words under its title (`folderPage/AboutBlock.tsx`) and its list
  leaves the row out (`tree.ts` `aboutNoteOf`, `aboutDrawn`). Search, AIs and
  other apps reading the bucket still see an ordinary file.
- **The sidebar hides only the app's own key** (owner, 2026-10-20). A
  folder's `about.md` and the workspace's `index.md` are left out of the
  sidebar, because opening the folder or the home draws them. An `overview.md`
  or `index.md` in a folder stays a row (`hiddenAboutNote`): agents write
  project overviews under those names and people look for them by name, and
  hiding them left a shared project's `overview.md` reachable only by a link
  Tex texted. Hiding every about note again fails "an older-named about note
  is still a row in the sidebar" in `treeMarkers.test.ts`.
- **It says it is a file.** The filename sits in the block's corner and opens
  the note; somebody who may write clicks the words to edit them in place
  through the console's one lent editor.
- **Long text folds.** Past about five lines it fades out behind "Show all", so
  a long description never pushes the folder's notes off the screen.
- **The root is the front page.** The top of the workspace uses `index.md` for
  this, and only `index.md`: a `README.md` at the root is whatever the bucket's
  maker put there.
- **Nothing is renamed.** Workspaces scaffolded earlier keep their `README.md`
  folder notes, and every reader accepts all four names in the order above. An
  untouched "Folder placeholder." README is still never drawn as a description.
  The Undo of a just-made folder recognises it by its one empty `about.md`.
- **A note is only a description once it is written.** A new `about.md` is
  empty, and an empty one offers "Add a description" to a writer. Nothing
  invents a description on anybody's behalf, and nothing writes the folder's
  name into it, since a heading there would go stale on the first rename.
- **Names, never contents.** A listing carries names; asking the bucket for every
  about note on every expand would be a request per folder.

**`privacy.md` is unlisted** (owner, 2026-09-26: "no need to
show it to people"). It was a root row tagged "generated": read-only, not a note,
and saying nothing a person could act on that the visibility markers on the rows
it governs do not already say. `isUnlistedFile` is the placeholder test or
`isPrivacyManifest` (root only, folded as the gateway's `foldPath` folds it), so
the tree, the folder page, the loaded counts and the palette drop it together.
Only the console hides it. The gateway, `list_notes`, agents, Obsidian and the
export see it exactly as before, the server listing still returns it with
`readOnly`, and the tree still draws it while it is the open note. Search never
indexed it (`maintain.js`).

What is deliberately **not** changed is the share card. `previewChildrenFrom`
holds at most three names and would waste one on a placeholder, but the argument
in that function is that it adds no filter the privacy engine did not compute,
and a presentation rule is a poor first exception to it. It can move later, as
its own change, with its own test.

### A phone gets a path bar, which is half of the line that was deleted

`BrowsePane`'s own comment argued the breadcrumb off a phone at length, and the
argument is right about one thing and wrong about the other. Right about
**naming**: the note titles itself inside its own text, the visibility is a
Properties row, and a path pinned above the document is a second band of chrome
under a bar that already floats there. Wrong about **navigation**: a folder page
reached by a team link had no route to its parent at all, and the only way to
another folder was the drawer — the one surface a phone makes hardest to reach.
Deleting the row took both halves because they were one row.

`Breadcrumb`'s `pathOnly` is the half that navigates, and it is subtractive
rather than a second design — the same segments and the same press targets,
minus what a phone already says:

- **No leaf.** The next line down is the note's inline title or the folder's
  heading, so a trailing segment is the same words twice.
- **No visibility chip.** A folder states it in a sentence directly beneath. A
  note says nothing about it anywhere on its page: the Properties row that
  once carried it was removed by the owner (2026-09-27) because it controlled
  nothing and read like a setting to new people. The Share dialog is where a
  note's audience is read and changed.
- **The context is not a segment, it is the button in front of them.** It was a
  monospace segment, pressable, on the argument that it is not a label but the
  way *up* — without it the bar bottoms out one level short of home. That
  argument survives; what carries it changed.

  **This shipped wrong once and the record of that is the point.** The first
  answer was to *delete* the segment, on the reasoning that the strip above
  already named the context. That removed the duplication and the way up
  together: a top-level folder has no ancestors, so the path row was empty and
  nothing on the screen led back to the root of your own context. A thing that
  is in two places is moved to one, not removed from both — see *The context you
  are in moved to the breadcrumb* below.
- **And it scrolls horizontally.** `3-resources/books/reading-notes/…` is wider
  than 390pt within three segments; wrapping makes the band a variable number of
  rows and ellipsising leaves the segment you are standing next to unreadable.
  `ContextStrip`'s rule, one row down: nothing truncates, the row gets longer,
  the scroll absorbs it.

A top-level folder therefore draws no *segments* — its ancestors are empty — and
the row is the context button alone, which is exactly right: that button is the
folder above it. `FolderView` still takes a `contextLabel` for the root, which
is the one folder with no name of its own: a context's root folder *is* the
context.

**It is built once and handed to two surfaces**, because a note and a folder
scroll in different containers on a phone: `NoteEditor` owns its own scroller so
`NoteAccessory` can anchor to the region rather than ride away with the content,
so anything that must scroll with a note is passed *in* (`pathBar`, beside
`notices`) rather than drawn around it. Two copies of that line is how a control
ends up on one surface and missing from the other — which is what happened while
this was being written, and the note branch simply had no bar.

It scrolls away with the document rather than being pinned: it answers a
question people ask on arrival, and a permanent band costs a line of every note
forever.

**And the drawer this section argues against is now gone entirely**, which
makes the path bar the *only* way between folders on a phone rather than the
better of two. Nothing above changes: every reason it was built is still a
reason, and the one sentence that has stopped being true is "the only way to
another folder was the drawer". The section below is what that removal cost
elsewhere.

### The contexts moved into the scroller, because navigation is not a verb

The context strip was a slot in the phone's floating top bar. Two things about
that arrangement were reported from a phone by the person using it, and they
are one decision:

**A floating bar means the document runs behind it, and navigation has not
earned that.** The frame's shape at `compact` is deliberate — a full-bleed
document with chrome lying over both ends, so the first line can be scrolled out
from under the top and the last out from under the toolbar. The bottom toolbar
earns its place there because its keys are verbs about the note in front of you,
and a verb you cannot reach is a verb you do not have. A row of context pills is
not a verb about anything: it lay across the twentieth line of somebody's note
at every scroll position, with no scroll position that clears it. "The top
workspaces should scroll with the note; to change workspace I should have to
scroll up."

**And it said the context twice.** The strip named the current context one line
above a breadcrumb whose first segment named it again — on a 390pt screen, two
of the few rows it has.

So the contexts went to where the path already was. `features/console/NavBand.tsx`
is the band: the contexts on top, the path under them, both inside whatever
scroller the surface owns — `BrowsePane`'s on a note or a folder,
`EditorRegion`'s on Map, Connections and Settings. It scrolls away with the
document and comes back by scrolling up, which is what was asked for. The
duplication is gone because the band names the context in exactly one place, the
lit pill, and the path below starts at the first folder.

Three consequences that are decisions rather than placement:

- **The context you are in moved to the breadcrumb, and the strip is what you
  can switch *to*.** `stripOrder` drops the current context; `CurrentContextPill`
  draws it at the head of the path row, as the same pill object, and pressing it
  opens the context's **root** (`browseHref`, never `contextHrefFrom` — "where
  you last were" in the context you are standing in is where you are). One name,
  one place, and the press does something.

  The owner's description is the specification, and it is quoted in `NavBand`
  because the first implementation got it backwards: *"the button for that
  workspace should essentially move to the breadcrumb… that workspace button
  removes from the workspace column, but is put in the breadcrumbs column. So
  I'm still able to get to the root."*

  Three consequences. The strip has no lit pill and nothing on it is
  `aria-selected`, because every pill goes somewhere you are not. `stripEntries`
  draws the row at one entry rather than two, since none of them is a label any
  more — and somebody with one workspace and no others now gets **no** strip and
  their name at the head of the path, which is the better trade. And the
  long-press menu moved with the pill: context Settings is reached on a phone
  through that menu and nowhere else, so leaving it behind would have taken
  `/console/[slug]/settings` off the phone entirely.
- **Row two is one scroller.** The button and the segments are one line — *this
  context, then this folder* — and two scrollers would let the button sit still
  while its own path slid out from under it. So `NavBand` owns the `ScrollView`
  and `Breadcrumb.pathOnly` returns bare segments into it. It carries the
  strip's falloff for the strip's reason, and that was found in a browser rather
  than by a test: a deep path overflows this row far more often than the
  contexts overflow the one above, so the row that needed the fade most was the
  one that shipped without it.
- **The strip is built by the layout and passed down, not rebuilt at the leaf.**
  It needs the context list, the recently-visited log and the router, and it has
  to be drawn two levels below. A second one assembled where it is drawn is two
  copies of a control, which is how one of them ends up with a handler the other
  does not have — the failure `NoteEditor.pathBar` already exists to prevent one
  layer down. It travels as a `ReactNode` through a context (`NavBandProvider`).
- **The band pays the horizontal gutter for both of its rows, and the caller
  decides the number.** The strip took the top bar's `space.x3` while it lived
  there and had no padding of its own; dropped into a scroller it sat flush
  against the glass, a row of pills a quarter-inch to the left of the note under
  it. Which number is right depends on what the band is above and only the
  caller knows — `layout.readingMargin` over a document, nothing at all inside a
  pane whose content container already pays one — so `Breadcrumb.barPath` gives
  its own up and takes the band's.
- **The frame's top row is two slots now, not three.** The account mark stays
  pinned at the leading edge because it is the product's only sign-out and a
  control you have to scroll to find is one somebody concludes is missing; the
  trailing capsule is untouched, because the scope and Share act on what is on
  screen and were never navigation. `appFrameRender.test.ts` asserts the pair
  and their order; `consoleChrome.test.ts` asserts that the strip is on the
  screen and inside the band rather than in the bar.

What did **not** change is the landmark: the strip is still the phone's single
`role="navigation"`, labelled `Contexts`, and the bottom row is still a toolbar.
Moving a landmark down the tree does not remove it, and
`consoleChrome.test.ts` still counts exactly one on a mounted phone console.

### A phone has no left panel, so the one thing its footer said had to move

The rail sheet, the file-tree drawer, both toggles and their scrim are gone at
`compact`; navigation is a context strip (in the scroller, above the path — see
the section above) and a seven-key bottom row, neither of which has to be
summoned. `features/app/frame.ts` carries the
whole of that decision and amends its own paragraphs in place.

What that removal cost is one line, and it is worth naming because deleting it
with the panel would have been silent. The tree's footer read
`R2 · workspace · 62% indexed · 12 notes, 8 folders` — the storage binding, how much
of the context is in the hosted index, and how much of the tree has actually
been read — and its own comment recorded *why it was on a phone at all*: at
`compact` the frame draws a bottom toolbar and **no status strip**, so without
it the only way to learn how far a backfill had got was to open settings, which
is precisely the state that made a stuck backfill and a working one look
identical for hours. Two of those three facts had no other route on that
density at all.

**It is the foot of the context root page now**, composed by
`features/console/files/contextFoot.ts` and drawn by `FolderView`. Four things
about that are decisions rather than placement:

- **The root page and not every folder page.** The three facts are about the
  *context*, and the root is the one folder page that **is** the context —
  `FolderView` already took a `contextLabel` for exactly that. `loadedCounts`
  counts every listing that has been read rather than the open folder's, so
  under a subfolder's own rows the same numbers would be read as a count *of*
  that subfolder: accurate, misread, and worse than absent. A caption repeated
  under forty pages is chrome.
- **Compact only.** A pointer layout says all three already — the bucket and
  the tier are the top bar's chips, the percentage is the status strip's
  segment, the counts are the tree's own foot — and a second copy under the
  listing is the same facts twice on the density that never lost them.
- **One composer, and the words still come from `describeIndexProgress`.**
  That function is the owner-only gate as well as the phrasing: `notesIndexed`
  and `notesPending` are `undefined` for a member because the index counts
  private notes they cannot read, and a percentage is that total divided (see
  [search](../search.md), *The backfill percentage is derived*). Composing a
  figure at this call site instead is the natural shape of a second
  implementation and it hands a member exactly what the server withheld —
  measured, it reddens both member cases, the `off` case and two owner
  wordings.
- **Each of the three parts is omitted rather than filled in, and the three
  absences mean different things.** `undefined` storage is "the binding has not
  answered" and says nothing; `null` storage is "no bucket connected" and is a
  claim worth making; a `null` index figure is a member, an `off` context or an
  unanswered status and draws nothing at all — not a dash, not a `0%`. The
  counts are always drawn, because "Nothing read yet" is true of an unexpanded
  tree and an empty string is not.

**And the page it sits on had to become reachable.** With no tree, a phone
landing on `/console/@slug` with no `?note=` drew "Choose a note to read or edit
it. Right-click any row — or press and hold on a phone" — a sentence naming a
gesture with nothing on the screen to perform it on, and no route to a single
note in the context. `BrowsePane` draws the context's own root folder there
instead, at `compact` only, as a **render fallback and not a `select("")`**: a
selection written there would be a third writer of the relationship
`useNoteAddress` owns two directions of, and `noteAddress.ts` exists because
that relationship oscillates when more than one thing drives it. A pointer
layout keeps its empty state, where "choose a note" names a tree that is on the
screen.

**The navigation landmark moved with them too, and for a while it did not
arrive.** `AppFrame` declares `role="navigation"` on exactly two things, the
rail column and the rail sheet, and neither is rendered at `compact`. The
assertion that a phone had one was written about the sheet and was deleted with
it, so a phone-width browser window had **zero** `<nav>` landmarks: every pill
and every key kept a real `aria-label`, and a screen-reader user rotoring by
landmark — or anything that jumps to `<nav>` — could not find the navigation at
all. Labelling each control and being able to find the group of them are
different capabilities, and the second one was lost silently.

The **context strip** carries it: `role="navigation"`, labelled `Contexts`
rather than the rail's `Console`, which needs no disambiguation because the two
are never on screen together. The **bottom row deliberately does not** — it
stays `role="toolbar"`, named `Console actions`. Six of its seven keys are verbs
about the open note, and calling a row of verbs "navigation" because one
destination sits at the end of it behind a separator makes the landmark mean
less rather than more. `contextStrip.test.ts` holds the declaration and
`consoleChrome.test.ts` counts the landmarks on a mounted phone console —
exactly one, and not the toolbar — because a component that declares a role
correctly while the density renders none of it is the failure this replaces.

**Sign-out moved with the panels and had to grow.** It is the only sign-out
control in the product; it was at the foot of the rail, which a phone can no
longer reach, and it is now the pinned account slot at the leading end of the
top row — since the contexts left that row, the only thing in it at that end. The mark stays `layout.accountAvatar` (34) and the pressable around it
is `layout.minTouchTarget` — it had been padding by 4, so the target was 34 and
under the floor, and the row's width budget in `tokens.ts` and `AppFrame` was
written against the mark rather than the target. Both are corrected there.

What a simplification of any of this costs, and the tests that fail:
`indexProgressSurfaces.test.ts` carries the sabotage table for the figure
itself, `noteChrome.test.ts` follows each of the four things the tree's footer
carried to where it went, `storageUnknown.test.ts` holds the three-valued
binding on this new surface — a guard that measured **zero** failures until
those three cases were written for it — and `consoleChrome.test.ts` holds the
strip, the bottom row and sign-out's 44pt.

### A copy is one press, and it is confirmed outside the modal

Copy link on a share put nothing on the clipboard and said nothing about it,
on iOS. The cause is a rule about *when*: Safari grants the clipboard to a call
made inside the user activation a press starts, and the dialog awaited a round
trip — minting the share row — before writing. That spends the activation, the
write is refused, the caller correctly declines to claim a copy it did not make,
and the button silently stays "Copy link".

So **minting and copying are one call** (`FileBrowser.copyShareLink`), and
`copyDeferred` is what makes that possible: `ClipboardItem` accepts a *Promise*
for its data, so the write is issued inside the gesture and the round trip
settles inside it. Browsers without that form throw on construction and fall
back to awaiting and writing — which is safe, because they are the ones that do
not enforce the window. Splitting it back into "await a URL, then write it" is
the tidy-up that restores the bug, and it restores it **on one browser only**,
which is why the test asserts the *order* rather than the clipboard's contents:
both versions leave the same text on the same clipboard everywhere else.

**A copy is invisible, so it is confirmed where the confirmation outlives it.**
The dialog used to relabel its own button "Copied" and stay open, which puts the
only evidence inside a modal the person has just finished with and then throws
it away when they close it. A successful copy closes the dialog and raises the
pane's notice; a failed one keeps the dialog open and the notice carries the
URL, because the clipboard is the only part that did not work and the person
still wants the link. On native there is no clipboard at all, so that is the
whole feature there rather than an edge case.

The `execCommand` fallback also had to be fixed to work on the platform it
exists for: `readonly` plus `select()` is the recipe every snippet shows and the
one iOS ignores — it refuses to select a read-only field, so the copy takes
whatever was selected before, usually nothing.

### A write from outside the file browser has to say so

The console refreshes a folder whenever **it** writes into one — `save`,
`create`, `move`, `archive` each end with `refresh([parentPath(path)])`. Every
one of those is the browser changing the bucket and telling itself, which worked
for exactly as long as the browser was the only thing that wrote.

A meeting is the first write in this product that reaches the same bucket from
somewhere else. It went unannounced, and the symptom is the shape that makes
this a decision rather than a fix: **the phone that had already read the folder
was the one that did not show the note.** A client that had never opened
`0-inbox/meetings` fetched it on the way in and drew the meeting immediately;
the device that recorded it kept the listing it was holding. "After saving the
meeting it did not show up on the mobile app, but it showed up on the web app."
Nothing was lost — the note was in the customer's bucket the whole time — which
is precisely why nothing surfaced it.

`features/console/files/bucketWrites.ts` is the seam, and it is a bus rather
than a call for a reason in each direction. **The console must not know that
meetings exist**: it is a file browser over a bucket, and the second outside
writer must not need a second branch in it. **The meetings gateway must not hold
a console hook**: it runs from a screen the console does not own. Both import a
module that knows about neither.

Four things about it are decisions:

- **It carries the workspace and the path, and never the text.** This is a
  signal that a listing is stale, not a second channel for note bodies — a
  subscriber taking content from here would hold a copy the cache never saw, at
  a clearance nobody checked ([*A copy on the device is bounded by who read it*](#a-copy-on-the-device-is-bounded-by-who-read-it-when-and-whether-the-server-said-no)).
- **The reader checks the workspace.** One device is signed into several
  contexts and `useFileBrowser` is mounted for one of them; the same folder path
  is a different folder in a different bucket.
- **It refreshes the parent and every ancestor already held, not the parent
  alone.** A write into a folder that did not exist changes its *grandparent*
  too, and that is the ordinary case rather than the exotic one: the first
  meeting anybody records creates `0-inbox/meetings` under the `0-inbox` they
  are looking at, so a parent-only refresh fixed the second meeting and none of
  the first — the same symptom one level up. Held rather than all, because a
  refresh of a folder nothing has asked for is a request whose answer nothing
  draws; and the root is prepended by hand, because `ancestorsOf` starts at the
  first segment and never yields it.
- **It announces after the write resolves.** An announcement of a write that
  then failed makes every listener reload a folder to learn nothing, and raises
  the console's own "the file list did not reload" notice about an operation
  that never happened.
- **Nothing is buffered or replayed.** A console that mounts *after* the write
  reads the folder fresh on the way in; replaying would make it reload a folder
  it has just loaded.

The checks are `a meeting landing in a folder the console is holding reloads
that folder`, `a write to another context refreshes nothing here`,
`a meeting note announces the folder it landed in`, and `a write that failed
announces nothing` — the first two sabotage-tested against the effect and
against its workspace guard separately.

### A copy on the device is bounded by who read it, when, and whether the server said no

Three rules sit under the queue and the cache, and each of them was reachable
as a working exploit in the first version of that feature. They are separate
because they fail separately: fixing any one of them leaves the other two.

**A cached copy carries the clearance it was read at, in the key.** Every note
and listing on the device is a copy of an answer `scopeForRole` had already
filtered — an owner reads at `private`, everybody else is narrowed to `team`.
Membership is a row in the control plane that an owner changes from another
machine, and nothing on this device hears about it: `forgetContextCopies` fires
when a context *leaves* your list, and a demotion does not. So the clearance is
a segment of the key (`scopedKeyFor` in `features/offline/keys.ts`), not a field
beside the value — a demoted session builds a different key, misses, and takes a
round trip. A field would need a comparison at every read, and a comparison is
something a later call site can forget. `keyFor` is typed to `UnscopedKind`, so
filing a copy under no clearance at all is a compile error rather than a review
note.

`readableAt` is the direction and the direction is the security property:
`private` may read a `team` copy, `team` may never read a `private` one. Adding
`"private"` to the `team` answer is the one-line way to put the leak back;
losing the widening costs an owner a cache miss, which is the right way round.
Only `note` and `listing` are scoped. A draft and the queue are the person's own
typing, carry no clearance, and keying them by one would orphan unsent work on a
demotion — `waitingOnDevice` would still count edits the console could then
neither show nor drain.

**A refusal is never overruled by a copy.** The read paths fall back to the
device when a read fails, and the `catch` they sat on could not tell a captive
portal from a removed membership — so a revoked grant became a cache hit, with
an age stamp under it that made it read as considered. `isServerRefusal`
(`features/console/files/browser.ts`) splits the two on the same shape check
`toFileError` already uses: a `ConvexError` carrying `{ code, message }` is the
only thing this server produces deliberately, and anything else is transport and
may not deny somebody their own copy. **`OVERRIDABLE_STORAGE_CODES` is a list of
codes safe to override, never a list of codes that are denials** — an unknown
code is treated as a refusal, so a denial added next year is closed by default.
The inverted list reads the same and fails the opposite way.
`STORAGE_NOT_CONNECTED` and `STORAGE_UNUSABLE` are on it because they are raised
*before* `executeOperation`, after membership and role, so nothing was refused —
a person whose bucket is down is exactly who an offline copy is for.
`apps/convex/__tests__/storageCodePosition.test.ts` reads the allow-list out of
the console and pins that premise where it lives, because it is a fact about the
server asserted in another app.

**The sign-out clear is a barrier, not a moment.** `forgetEverything` had no
production caller at all for one release, and wiring it is only half the fix: a
`remove()` loop deletes the keys that exist while it runs, and every writer in
the offline layer is fire-and-forget over an async store fed by Convex actions
with no client-side timeout. The measured result was a private note body back in
`localStorage` *after* sign-out. So `endSession()` in `features/offline/epoch.ts`
is bumped **before** anything is removed, each mount captures the number once,
and every writer — and the drain — drops work from a session that has ended. It
re-arms by itself on the next mount, because a barrier that has to be lowered by
hand is one that stays raised the day somebody forgets. The clear never blocks
(being unable to end a session is worse than a cache that outlives one) and
never absorbs: it is bounded by a deadline, because a wedged bridge never
settles and a `catch` has nothing to catch, and it re-lists what it owns
afterwards rather than trusting its own removals. Leaving a context clears it
**on the server's answer, never on the request** — `leaveWorkspace` answers
`{ left: false }` for a row it did not find, and clearing on the press would
discard the copies of a context the person still has.


### The phone shell is the artboards' five pieces, and a visitor gets the same ones (2026-09-27)

> Superseded in part, 2026-12-25: the tree is the phone's Files page now
> (`phoneShell/PhoneFiles.tsx`). Nothing opened the `TreeSheet` or `RecentSheet`
> described below any more, and both are removed.

The owner approved the phone artboards (screens 1, 2, 7 and 9) on 2026-09-27.
Each piece is a change to the one shell, and none is a homepage-only surface: a
signed-out visitor differs only by data and permissions.

- **The bottom bar is a centred capsule of five icon keys**: Back (hold for
  Recent), Browse, Search, New, Recent. The › forward and ✓ save keys went.
  Browse opens the whole tree as a bottom sheet (`TreeSheet`), never dimmed:
  a tap on a note opens it and closes the sheet, a tap on a folder folds it in
  place, and the note on screen is revealed and highlighted. It first opened
  the folder page of whatever was open, which read as "up a level" under a
  folder glyph and duplicated the breadcrumb; the owner picked the tree sheet
  with Recent kept on 2026-09-28 (artboard option B). A save the queue can take by hand is
  still offered, in the note's footer, on every density. New opens the
  existing create menu, drawn as a bottom sheet (`Shell`'s `sheet`). Pinned by
  `bottomRowWidth.test.ts`, `browseKey.test.ts` and `createPrompt.test.ts`.
- **Top right is one capsule: read/edit and •••.** Share moved into •••, which
  opens a "note actions" sheet with Share…, Rename, Move to…, Copy link, and
  Move to archive (or Restore). Every row reuses an existing action
  (`runMenuAction`, the share dialog, `copyShareLink`, the visitor's own
  `share`). **Comments and History are not on it**: the console has no
  comments hook and no per-note history surface to open, and a row that
  pretends otherwise would be inventing an operation. Copy link needs share
  rights, so a member who is not an owner does not get it. A visitor sees
  Rename and Move to… (in their tab) and Copy link. See `noteActions.ts`.
- **The account slot, top left, is `SwitcherMenu`'s `"phone"` trigger.** Signed
  in, it is the avatar and opens the desktop card's rows as a bottom sheet:
  workspaces with the current one ticked, New workspace, Meetings, Settings,
  Sign out. A visitor gets a "Sign in" pill in the same slot, opening the same
  sheet with Sign in and Create workspace. The forked phone popover
  (`consoleAccountSlot`) and **the workspace chip row above the path are
  gone**. The path row keeps the context you are in at its head, so the way
  up survives. The sheet lists workspaces in the card's order, not in the
  strip's recency order. Choosing one on a phone still resumes where you were
  (`contextHrefFrom`). `routeReachability` claims these as the `account`
  region, and the `contextStrip` region is deleted.
- **Presence on a phone is 18pt faces overlapping by 6**, still three and a
  "+n" (`pileGeometry`).
- **A visitor is told the truth.** The note foot says "Your edits stay in this
  tab" rather than "Saved in your bucket", and the folder page's sentence about
  who can read the folder is not drawn for them.
- **A folder page on a phone has Select.** A button over the listing enters a
  multi-select mode, and a long press on a row is the shortcut in. On a
  phone, that gesture no longer opens the row's menu, which is instead one
  press further in: one picked row's Actions is that row's menu. Actions opens the
  tree's own selection menu (`FolderMenu.onSelection` → `menu.ts`'s
  `selection` target → `runMenuAction`). Rename is there for one row; move,
  archive or restore, and delete are there for several. Share is not offered,
  for the reason the listing's row menu gives. Every target is padded to 44pt
  because `hitSlop` is inert on react-native-web. `PressRow` now forwards
  `onLongPress`, which it used to drop, so the native long press did nothing.
  Pinned by `folderSelect.test.ts` and `noteChrome/folderSelect.test.ts`.

Content under the floating bar already pays for it: `contentInsets.bottom` is
spent as scroller padding (`DocumentSurface`, `noteEditor/scroller`), so the
last line scrolls clear.
