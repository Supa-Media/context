# App and console — note editing surface

### A note may declare the mode it opens in, and the person still outranks it

Reading mode is a *session* mode and the section above it says why: it is how
you are working, not a property of the file, and resetting it on every selection
"makes it a property of the note rather than of how you are working, and then it
belongs in the file rather than here".

For one kind of note it does belong in the file. A page whose content is a
` ```form ` fence is drawn as a fillable form **only while the note is read** —
that is the rule directly above, arrived at for reasons that are not going to
change — so the one page in the product whose purpose is to be *used* rather
than written opened as a code fence, and everybody who visited it had to find
the eye in the trailing group first. The owner's words: forms should "be easily
sent without more clicks".

So a note may say so in its frontmatter, and `files/viewMode.ts` reads it:

```yaml
---
view: read      # or reading, preview; and edit, editing, source
---
```

Four things are decided here rather than left to the next reader.

**It is frontmatter, not a key in the `form` block.** The question is "how does
this page open", which is true of a note with no form in it at all — a
long reference someone only ever reads, a diagram page — and a block that
declares it would answer it only for pages with blocks. It also keeps
`forms.md`'s rule that the fence declares the response path and nothing about
presentation.

**`obsidianUIMode: preview | source` is read too, and ours wins on a tie.**
These buckets are open in Obsidian while the console is looking at them, and
that is the key Obsidian already honours for exactly this. Honouring it costs
one row in one table and means one line in the file rather than two that can
disagree; refusing it would have meant every form page carrying both.

**A value neither table knows is ignored rather than guessed at.** The note
opens however the person was already working, which is what every note did
before this existed. `view: readonly` is not "near enough to `read`": a key
that half-works is worse than one that does nothing, because the author
believes they were understood.

**The declaration is a default, so it is a second layer and never the mode
itself.** `readMode.ts` holds the person's `chosen` and the open note's
`declared`, and everybody reads `declared ?? chosen`. The first version
collapsed them — a declaration simply called `setReadMode` — and it is wrong in
the direction nobody reports as a bug: opening one form page would put the
*session* into reading mode, and every ordinary note opened afterwards would
come up unwritable with nothing on screen saying why. A file may decide how it
is opened; it may not decide how you work. For the same reason the declaration
is applied once, when the note's identity changes: pressing the pencil wins for
as long as that note is open, which matters because the one place a `form` fence
that will not parse can be fixed is its source.

What this costs, stated: a note stored encrypted declares nothing the console
can see, because what it holds is the ciphertext and the envelope's plaintext
frontmatter is the encryption marker rather than the note's own. Such a note
opens in the session's mode. And nothing *writes* the key — `frontmatter.ts` is
a reader and gains no serializer for this, so setting it is typing a line, or
asking an agent to.

**The tests that fail if this is reversed**: `a declaration does not follow you
onto the next note`, `the person's own mode still persists across notes` and
`the pencil outranks the file, and keeps outranking it` in
`apps/mobile/__tests__/noteViewMode.test.ts` — the three that collapsing the
layers turns red while every parsing test stays green — plus `a note that
declares \`view: read\` opens read, with no press at all` in
`noteChrome.test.ts`, which is the only one that fails if `BrowsePane` stops
calling the hook.

### The `--lp-*` palette is a contract between two hosts, and a missing one fails silently

Every rule drawn inside the note editor names its colours as `--lp-*` custom
properties rather than as values, because the identical stylesheet runs in two
places: the browser, where `LiveEditor.web.tsx` sets them from `useColors()`,
and the iOS `WebView`, where they arrive over the bridge from `themeVars`. A
colour imported from the design tokens at the top of a shared module would be
the *build's* palette rather than the viewer's.

**The failure mode is why this is a decision and not a convention.** An unknown
custom property does not fall back and does not error: it makes its whole
declaration invalid at computed-value time, so `color: var(--lp-missing)`
resolves to `inherit` and the text silently takes whatever colour the app around
the editor happens to be using. That shipped. The web half declared six of the
set, `--lp-content` was not among them, and CodeMirror's own base theme
(`li[aria-selected] { background: #17c; color: white }`) won the completion list
— white ink on the light ground — while every form label, every input, the
status line and the link tooltip lost their colour by the same mechanism. All of
it was correct on iOS the whole time, which is exactly why looking at the app
never found it.

So the guard is a **relationship rather than a list**: `liveEditorMount.test.ts`
mounts the editor, reads every stylesheet actually in the document, and requires
every `--lp-*` any of them reads to be one the base `.cm-lp-root` rule declares.
Reading the live document rather than importing the themes is what makes a theme
the test forgot to import impossible to miss — the completion list's theme lives
in `linkComplete.ts`, a different file from the one that declares the palette,
and that distance is the whole reason the two drifted. Restricting to the base
block is what stops a property declared only inside the compact media query from
passing while being undefined at every width above the breakpoint, which is the
desktop console, which is where it was reported.

**A hairline is a token, not a fill.** There was no `--lp-line` for a long time,
so anything that wanted an edge borrowed `--lp-code-bg` — the code fence's
*background*, which is `#F5F5F5` on a `#FFFFFF` ground. Every such border was
invisible in light mode, and two separate pieces of work reached that conclusion
independently within a day. `--lp-line`, `--lp-line-strong` and
`--lp-focus-ring` come from the palette's own `line`, `lineStrong` and
`accentDim`; the guard above is what keeps both hosts declaring them.

### One save status, and a control only where pressing it does something

Measured in a real browser against `/e2e-fixture`, at 1440×900: the foot of a
resting note carried the sentence **"Saved in your bucket"** at x=16 and a grey
pill reading **"Saved"** at x=1344 — same row, same moment, same claim, two
visual languages, opposite ends of the window. The same note at 390×844 carried
the sentence alone. So the console said one thing twice, and only on the screen
with the most room to say it once.

The sentence is the half that stays. `NoteEditor`'s own header calls it the
strongest promise in the product, and it is the only half that can tell the
truth about the two states that reach it falsely — a queued draft is on this
device and not in the bucket, a cached body came off this device — which a
one-word pill has no room to do.

The pill is not deleted, because in two states it is not status at all:
`saveButton` is pressable exactly where autosave refuses, a failed save and a
conflict, and the manual route has to stay reachable there. So the rule is the
one that keeps that reason and drops the duplication: **the save control is
drawn when pressing it does something, and not otherwise.** `NoteEditor`'s
status row reads `button.disabled` as *whether to draw this*, not as *how it
should look*.

Every arm it removes is an arm whose sentence already said the same thing, in
words that say it better: `Saved` under "Saved in your bucket", `Saving…` under
"Saving…", `Queued` under a queued draft's own message, and `Read-only` and
`Encrypted` under the notice at the head of the note rather than one word at the
foot of it. `saveButton` still computes all of them and `autosave.test.ts` still
checks all of them — what changed is which reach the screen.

What it costs: a person on a pointer layout no longer has a permanent target at
the foot of the note to aim at, so "where is Save" is answered by the state
rather than by muscle memory. That is the trade, and the states where somebody
actually needs it are exactly the states that still draw it.

The guard is `offlineEditorRender.test.ts`'s "the save status at a pointer
width", which mounts the editor at 1440 and at 390 and asserts the same save
controls at both — and asserts each width alone, because `mount` fires a
`resize` that every editor still on screen listens to, so two held open and
compared afterwards compare one width against itself. Written that way, the case
was green against the defect it exists to catch.

### The browser-reachable console is the console, at every density

`/e2e-fixture` is the only console in this repository anybody can open in a
browser — every other route wants a session and a deployment — so it is what the
WebKit suite drives, what a screenshot of "the console" is taken against, and
what a person looking at this product in a real browser is looking at.

It was the phone console at every width. `E2EFixtureScreen` wires `BrowsePane`
under a `NavBandProvider` exactly as the console layout does, and `BrowsePane`
draws that band at compact only, because at medium and wide the contexts are
`ConsoleRail`'s — one switcher per density, never two. The fixture mounted the
compact half and not the pointer half, on the argument that `AppFrame`'s regions
were not what the WebKit cases press.

Measured in Chromium at 1440×900, that argument's bill: the whole console
answered **three** `[role=button]` elements — an avatar, one breadcrumb crumb
and the save pill — and a person could not reach another context at all. The
same fixture at 390×844 drew `@lk` and `@public-worship` above the path. A
reachable-contexts affordance visible on a phone and absent on a desktop is
backwards, and "a session resolves to a *set* of accessible contexts" is the
product rather than a layout preference.

**The product was right the whole time**, which is the part worth recording: the
rail has carried the contexts at medium and wide throughout. What was missing is
that nothing said so. `consoleChrome.test.ts` asserted the strip at 390 and
nothing at 1440, so the claim that the console has a switcher at every density
was resting on nobody having checked — and the fixture, which is what people
check *with*, reported a defect the product does not have.

So: the fixture takes the density decision the way the product takes it
(`densityFor` and `regionsFor`, not a width literal) and mounts the real
`ConsoleRail` in the mode those functions answer, with the account block in the
rail's foot where the product puts it. `AppFrame` is still not reproduced — the
column is a plain `View` at `layout.railWidth`, and the hairline and surface
fill stay that component's, pinned by `appFrameRender.test.ts`.

Two guards, deliberately in different places. `consoleChrome.test.ts`'s "every
context this account can reach is on the screen" asks the **product** the
question at 390 and at 1440 and does not care which component answers — its mock
grew a second context, because a one-context account renders identically whether
or not a switcher exists. `fixtureConsoleDensity.test.ts` asks the **fixture**
the same question, and asserts the strip and the rail are never both on one
screen. Sabotage: `rail: "hidden"` in `regionsFor`'s wide arm fails six cases
across the two files.

What it costs: `settings.spec.ts`'s pointer-width case reaches Settings through
`rail-settings` rather than the compact account menu, because the compact block
is no longer drawn at that width — one control where the product has one, rather
than a stand-in for a region that was missing.

### The note is a measured column, and the demo note stopped faking one

Measured in Chromium at 1440x900: the element holding the first sentence of the
console's own demo note was **1160px wide, with `max-width: none` on every one
of its first eight ancestors**. Prose was full-bleed across whatever width the
editor pane had — about 150 characters to a line, roughly double the 60-75 that
is comfortable to read — and there was no `max-width` anywhere in either of the
editor's two stylesheets.

**Why nobody had seen it.** `placeholderData.ts` authored
`1-projects/context-lc.md` as hard-wrapped source lines of about fifty
characters, and that note is `defaultSelection` — what the console opens on,
what the e2e fixture shows, and what every screenshot of the editor has ever
contained. The newlines were doing the wrapping. A reader saw a tidy column that
the layout had nothing to do with, so every visual check of this editor passed
while a real note, written the way people write them, ran to the full width of
the window. The fixture is now normal unwrapped paragraphs — same wording, the
browser's line breaks — and re-wrapping it would hide this whole class of bug
again.

**The measure is `--lp-measure`, one value for both densities, relative to the
type rather than in pixels.** `layout.readingMeasureEm` is 36, so the column is
36 times the note's own font size: the same line at 14.5px beside a file tree
and at 16px on a phone, where a pixel width would have been two numbers to keep
in step. Measured in a browser, 36em is 522px in the console's face and holds 68
characters; prose in a system sans averages 0.45-0.55em a character, so it lands
between about 65 and 80 across faces against a comfortable band of 60-75. On a
phone it cannot bind at all — 342pt of text inside 24pt gutters is far narrower —
so `--lp-pad-x` still governs there, which is the point rather than an accident.

**`em`, not the `ch` that nominally means "characters", and CI is why.** The
first version of this was `62ch`. `ch` is the advance of the digit zero, so it
tracks a face's *digits* rather than its prose, and the two diverge: the same
declaration measured **75 characters in Chromium and 91 in WebKit on the same
Linux runner**, which the WebKit job caught before this merged. `ch` was
ambiguous a second way as well — a font-relative length inside a custom property
may be resolved where the property is declared or where it is substituted, and
engines differ; the note's wrapper is Times New Roman at 16px while the note is
a sans at 14.5px, so those are two different lengths. So the property now
carries a **bare number** and the rule that draws the text multiplies it by
`1em` there, against the type it is measuring. The unitless value is asserted on
both hosts: a unit sneaking back in is that ambiguity returning silently, on one
engine only.

**Nothing is allowed to be wider than the prose.** The constraint is on
`.cm-content` rather than on `.cm-line`, because a table, a form and a rendered
diagram are block children of the same element: measure the lines alone and each
of those starts at a different left edge from the paragraph above it, which
reads as broken layout rather than as a wide table. A wide table gets its own
horizontal scroller (`.cm-lp-grid`, which already had one) so it stays inside
the column instead of dragging the document sideways.

**It is padding, not `max-width`, and that is the one non-obvious line.**
`max-width: var(--lp-measure); margin-inline: auto` draws exactly the same
column and was measured and rejected: it leaves `.cm-content` 572px wide inside
a 1192px pane, so a click in the 310px either side lands on `.cm-scroller`, the
editor never takes focus, and clicking beside a line to put the caret in it does
nothing. That is half the note's apparent area no longer being the editing
surface — a worse bug than the one being fixed, and an invisible one, since the
page looks right. So `.cm-content` keeps the pane's full width and the column is
cut out of it with `padding-inline: max(0px, calc((100% - var(--lp-measure)) /
2))`: CodeMirror still maps a click in the margin to the nearest position, and
the `max()` floor hands the width straight back once the pane is narrower than
the measure, which is the phone. `readingMeasure.spec.ts` clicks in the margin,
so the tidier-looking recipe cannot come back quietly.

**It is declared twice, and that is the whole lesson.** The same
stylesheet runs inside the iOS WebView with the palette arriving over a bridge,
and an undeclared custom property makes its *whole declaration* invalid at
computed-value time — not an error, not a fallback. So `--lp-measure` is in the
base `.cm-lp-root` rule (`LiveEditor.web.tsx`), in the guest's `:root`
(`files/webview/styles.ts`), and in `themeVars` (`files/webview/host.ts`), and
`liveEditorMount.test.ts` and `webviewBridge.test.ts` hold that relationship
from both ends.

**The guard that proves it binds is not in Jest.** jsdom lays nothing out, so no
unit test here can tell a `max-width` that binds from one that does not — which
is exactly the state this editor was already in.
`e2e/webkit/readingMeasure.spec.ts` drives the built web export in a real engine
at 1440x900 and at 390x844 and asserts the rendered **column in em** (tight —
that one is the layout's own arithmetic) and the **character count** (loose —
that one is the font's), that the column is centred and its margins still take a
click at the first width, and that `--lp-pad-x` alone governs at the second. It
measures the line box rather than `.cm-content`, because `.cm-content` is
deliberately still the full width of the pane, and it logs the width, the em
multiple, the count and the resolved face on every run, so a failure names the
font it is arguing with rather than only a number.

### An icon reaches for a path only when a rectangle cannot hold one weight

`Icon.tsx` draws the set from `View`s — borders, radii, transforms — and the
header argues at length for why, against both an icon font and
`react-native-svg`. Two of the forty-odd icons are now stroked `<Path>`s
instead. This is the rule that keeps it at two, and the evidence that earned
the exception.

**The refusal had two grounds and both expired.** The first was the dependency:
native, so it would land in `native-deps.json` and need a fresh development
build before anyone saw an icon. It has been in `package.json` at 15.12.1 and in
`native-deps.json` `core` since the baseline was over-provisioned ahead of the
first binary — every build already carries it, so there is no build to wait for
and nothing to gate. The second was the load-bearing one: *"there is no icon
here with a curve a rectangle cannot fake."*

**The eye is that curve, and it took three attempts to say why.** A rectangle
*can* fake a curve. What it cannot fake is **a curve at constant stroke
weight**, and every failure was that one fact arriving in a new disguise:

1. A `shackle` over a `cradle` — the padlock's arch and its mirror. Those carry
   left and right borders, which closed the almond into a capsule with a dot in
   it. That is a toggle switch, and it read as one in the toolbar.
2. One rounded border per lid, then a semicircle stretched sideways to kill the
   straight run a clamped corner radius leaves across a wide shallow arc. That
   removed the switch and exposed what the borders had been doing all along: a
   corner between borders of different widths is drawn as a wedge running to a
   point, so the stroke arrived at each canthus at nothing.
3. The true arc walked as round-capped `bar`s. Uniform weight at last — and the
   caps that let consecutive segments join are the same caps that bulge past a
   curve this tight, so it read as a beaded chain.

A stroked path has none of those failure modes, and the reference the owner
supplied — one weight the whole way round, lids meeting in points, an iris large
enough to nearly fill the almond — is not reachable from `borderRadius` at all.

**So: reach for a path only when the drawing needs a curve at constant weight.
Everything a rectangle can fake stays a rectangle.** Without a stated trigger
this becomes a slow, unargued rewrite in which forty working drawings are
churned one at a time for no gain. `eye` and `pencil` qualify; nothing else in
the set does today.

**What a "simplification" back to borders would cost**, and the guards that
fail. Path data stays in the same unit space (`viewBox="0 0 1 1"`) and the
weight is still `strokeFor(size)`, expressed as `strokeWidth = w / u` — so a
path icon is held to every set-wide claim the others are, rather than quietly
dropping out of them. `icons.test.ts` reads the geometry back out of the DOM:
it samples arcs rather than reducing them to their endpoints, because an arc's
bulge is the part that leaves the box, and it holds `eye` and `pencil` to
"stays inside its box" in the stroke's own terms — half the weight hangs outside
the outline, and that half has to fit too. The guard that is the actual finding
is **one weight all the way round**: it is cheap, exact, and it is the thing
that was wrong in all three earlier attempts. Sabotaged three ways — the iris at
a different weight, the eye widened until the stroke overhangs, the outline left
open — each fails exactly one test and no others.

### The read toggle's glyph is the act, so the accent fill is gone

The note's trailing capsule carried one eye, lit by `selected` while reading.
The argument for the fill was real: one mark cannot draw both "will hide the
markup" and "will bring it back", so the state went into the fill and the label
carried the act — the same rule `ICON_NAMES` states for the padlock that group
used to hold.

Two marks can draw it. The control now shows an **eye while you are editing**
(press it to read) and a **pencil while you are reading** (press it to edit), so
the icon and its `accessibilityLabel` say the same thing at last.

**Once they do, the fill is not merely redundant — it is wrong.** It would light
the *pencil*, and a lit control in this chrome means "this mode is on", while
the pencil means "press to start editing". Keeping both would be one signal
contradicting the other on an unlabelled 20pt target.

`_layout.tsx` (the phone) and `BrowsePane.tsx` (every pointer density) take the
same swap, because it is one control in two places rather than two controls.
`noteChrome.test.ts` asserts the label and the glyph together, reading
`data-icon` — which is why `Icon.tsx` puts the name in the DOM at all: a drawing
has no text, so without it "the mark changes when the mode does" is
unassertable.


### Properties are edited in the panel, one line at a time

The Properties panel was a reader, on the argument in `frontmatter.ts` that a
YAML writer which misunderstands a line rewrites somebody's note into something
they did not type. The consequence was that nobody could edit a property: on a
pointer layout the block is hidden in the editor until the caret finds it, a
phone's editor never holds it, and the panel's last row said "Add property —
from a desktop, for now". An owner reported it as a bug, which it was.

The panel now changes a value in place, removes a property with its ×, and adds
one from its last row. The write is `setNoteProperty`, the one a folder list
already uses for a status: it changes that key's line and no other byte, and
refuses rather than guesses when what it wrote would not read back as the value
given. The panel only offers rows the reader and the writer agree about — a
top-level `key: value`, the last of a repeated key, not a list, not a nested
map's child, and never `visibility`, which `privacy.md` decides. Everything else
is still drawn, read-only, and still editable in the file. The change goes
through the editor's own `onChange`, so it saves, merges into a collaborator's
typing and undoes like a keystroke; reading mode and read-only access show no
controls at all. `true`, `false` and plain numbers are written bare, because a
website page accepts `draft` and `nav` only that way — the first cut quoted
them and would have turned a published page into a problem.

A "simplification" to a generic YAML serializer would cost the property the
writer rests on: every other byte of somebody's note stays theirs.
`apps/mobile/__tests__/notePropertiesEdit.test.ts` fails if a change touches
another line, if a list or nested child is offered for editing, if adding
overwrites an existing key, if a reader is offered controls, or if the phone
path writes the body instead of the note.

### On a touch screen, a tap on a heading does not reveal its `#` (2026-09-27)

Live Preview brings markup back where the caret is, because you cannot edit
syntax you cannot see. With a keyboard or a mouse that is right. On a phone
the caret is also wherever a thumb landed on the way to reading, and a heading
is the widest target on the screen: every tap on a title made it jump sideways
to `# Title`. The design review of 2026-09-27 (artboard 6) asked for it to stop.

**The rule.** After a caret placed by a finger or a pen (`pointerdown`'s
`pointerType`, held in the `caretInput` state field), a heading's marks stay
hidden for a caret anywhere in its words, and reveal only when somebody works
on the marks themselves: a selection that overlaps them (a long-press drag, a
select-all), or a caret strictly inside them — between two `#`s, or between
the last one and its space. A tap cannot put the caret there, because the marks
are not on screen, so only editing can. Typing `#` at the start of the line is
exactly that: the heading becomes `## Title` with the caret between the
hashes, and the marks show while the level is being changed. An arrow key
(any CodeMirror motion, `select` without `.pointer`) or a mouse click switches
the rule off again, so an iPad with a keyboard and every desktop reveal as
they always did.

**Headings only.** `**`, a link's brackets and the rest sit inside the words
being edited and are narrow; a tap on them is usually a tap to edit them.
Extending the touch rule to them is a separate decision.

**What a simplification costs.** Gating on "is this a touch device" rather
than on the input that placed the caret breaks an iPad with a keyboard in one
direction and a touch laptop in the other. Hiding the marks for every caret
on touch removes the only way to change a heading's level on a phone.
`apps/mobile/__tests__/livePreviewTouch.test.ts` fails if a finger reveals the
marks, if a mouse or arrow key stops revealing them, or if typing `#` at the
line start does not.

### A note on its way is drawn as loading, and its read starts on the hover (2026-10-11)

The owner: opening a note "displayed the 'write in markdown' empty file text
and then later populates with the actual text after 2-3 seconds … speed is
essential, especially for a notetaking app."

**An empty note and a note that has not arrived never look alike.** Until the
editor holds the selected note, the region draws `NoteLoading` (blank for
150ms, then quiet bars) instead of the editor, so the placeholder can only ever
mean the note is empty. Reverting it fails `noteLoadingState.test.ts`.

**No page is held for a note (Dev, 2026-12-21).** "i hate the fact that it
stills renders the previous note for a split second even though ive clicked on
another note", and a note link on a phone showed Notes home for seconds before
the note. This reverses the owner's 2026-09-28 hold: the region moves to the
note at once and draws `NoteLoading`, on a desktop and on a phone, from a list,
Home or a link. A folder page still waits to arrive whole (`PAGE_WAIT_MS`).
`noteSwapHold.test.ts` fails if a note is held for again.

**The read starts when the pointer rests on a note's row** (65ms, or at once on
press-in), and the open that follows uses that answer (`notePrefetch.ts`). It is
the read early, never a cache, which is why it keeps the online-means-server
rule: used once, dropped after 8s, a failure forgotten, never for the note the
editor holds (its answer would predate the typing on screen). A pointer passing
over a list on its way somewhere asks for nothing.

**On the server, nothing an open waits on is asked for one after another
without a reason.** `runFileOperation` asks for the binding, the note cap and
the encryption key together, and `readFile` asks for the note while
`privacy.md` is on its way; `canSee` still decides against the manifest before
a byte is returned. A hidden note is therefore fetched into the action's memory
and dropped, which no caller can observe; a "simplification" back to sequential
reads costs a round trip per open and fails `readFileOverlap.test.ts`.

**A folder page draws its name and description once.** A front-note heading
that is only the folder's name on disk with a sort number ("1-areas" over
`2-areas`, the README older folders were made with) is not a title, so the page
keeps its label instead of swapping to the number when the notes land
(`repeatsFolderName`); a heading in somebody's own words is kept. The folder's
own front note is read by name ahead of the rest (`loadFront`), so the
description no longer waits for every note the List and Board need.

### The phone's writing bar is drawn, and swaps to B I U over a selection

Owner, 2026-11-08, after "I don't love the icons on top of the keyboard … can
we do context style?" and "let's do checklist, bullet list, Aa, microphone,
bold italic, underline when a word is highlighted and the done button can be
changed to just look more like our UI style".

- The bar's keys are drawn in Context's own brush (`AccessoryGlyph.tsx`, the
  folder icons' strokes), not system glyphs.
- While words are selected the bar is bold, italic, underline and Aa; the list
  keys and the microphone come back when the selection goes. The editor reports
  `selected` with the caret line's state (`lineState.ts`); a web view bundle
  older than the field reads as "nothing selected".
- Underline is `<u>`…`</u>`. Markdown has none, and `<u>` is the one form
  Obsidian, GitHub and browsers already draw, so the file stays readable
  everywhere. The editor parses it as its own construct
  (`livePreview/underlineGrammar.ts`, tags hidden under the reveal rule), the
  share page and website draw it, and `tagToggle.ts` toggles it, because the
  run-counting rule in `markerToggle.ts` cannot count a tag.
- Done is no longer the one filled accent key: it sits on the bar's own grey
  with the word circled in pencil, the app's "this one" mark.

Reversing it: `noteAccessory.test.ts` ("words selected, the bar is bold,
italic and underline") and `livePreview/underline.test.ts` fail.

### Markdown's symbols stay hidden under the caret unless Show Markdown is on

Owner, 2026-11-08: "instead of exposing a lot of markdown details, we make it
a regular editor that supports markdown."

- With **Show Markdown** off, which is the default, the reveal rule stops at
  the caret: entering bold does not bring its `**` back, a heading never shows
  its `#`, a link never shows its address, a wiki link stays its name
  (`livePreview/symbols.ts`, `hiddenMarkRanges`' `never`). The buffer is the
  same Markdown; nothing about the file changes.
- Two things still come back: a code block's fences when the caret is in the
  block, because code is edited as its source, and a construct with nothing but
  marks in it (`#` just typed at the start of a line), or the key would look
  like it did nothing. The frontmatter keeps its own rule.
- Backspace and Delete act on the letter on screen: they skip hidden marks, a
  construct's last letter takes its marks with it, and Backspace at the start
  of a heading's words makes it a paragraph. A transaction filter, so the
  phone keyboard's own deletes are covered too. Hidden marks are atomic, so a
  caret cannot sit between two asterisks.
- The switch is Settings › Writing (the page Spelling became), kept on the
  account beside spelling (`spellingPreferences.showMarkdown`), so it follows
  the person to every device. On, the editor reveals as it always did, the
  touch rule for headings included.
- Formatting is reached through the writing bar, the Aa panel, the context
  menu and typed shortcuts, which turn into formatting the moment they close.
  A link's address is changed by holding the link (below).

Reversing it: `livePreview/markdownHidden.test.ts` fails (sabotaged: the
setting ignored fails 10, the Backspace filter removed fails 7, the
empty-construct check removed fails 1).

### Holding a link opens its menu (2026-11-09)

Owner, 2026-11-09: "for links can't it be a long hold to open a menu". With
Show Markdown off a link's address is never on screen, so holding a link is how
it is changed.

- A tap still follows the link. A hold opens a card with the link's words and
  where it goes, and under it **Open**, **Edit link**, **Copy link** (web links)
  and **Remove link**. A reader gets Open and Copy only. The look is the hold
  menu's, with its lift haptic (`LinkHoldMenu.tsx`).
- Edit link opens the same Link sheet that adds a link, over the link's words,
  and the pick replaces the whole link, words kept (a wiki link keeps them as
  its alias). Remove link leaves the words, caret after them. A bare address
  has no words of its own, so it offers no Remove.
- The hold is read from what the platform does, not by racing its recogniser:
  a still finger lifted late, or, on iOS, the platform claiming the touch and
  selecting inside the link's words shortly after (`linkHold.ts`). A finger
  that moves is a scroll.
- The held link is a mapped state field, so the menu's answer edits the link
  that was held, or nothing if its text changed meanwhile. The host checks a
  held link off the web view bridge before drawing it, and a web address must
  pass `webUrl` as `open-url`'s does.

Reversing it: `__tests__/linkHold.test.ts` fails (sabotaged: the late lift
ignored fails 1, the iOS selection path removed fails 1, Edit link writing the
selection instead of the words fails 2, the bridge skipping its check fails 1),
and `e2e/webkit/editor.spec.ts`'s hold case fails in a real engine.

### A note link shows the app's bars first, then the words, and nothing moves (2026-12-22)

Dev, 2026-12-22: "it loads a version that has no chrome at all, so when the full
page loads, its a jarring transition", and, shown the mock on a phone and a
computer, "sure build now".

A note link is drawn before the app has started by three plain scripts
(`apps/mobile/public/note-reader*.js`, added by the router). The bare page they
used to draw moved the title 100 to 133 points when the app arrived.

- **The bars go up at once**, before the note is read, for anybody with a
  session on this device: the phone's one bar over the note, or the computer's
  tab, note bar, tree column, rail and status row. They are a picture until
  the app draws the working ones over them. ‹ is a real link meanwhile.
- **Controls that depend on a role wait for the role**, so nobody is shown a
  Share they do not have.
- **The words land where the editor will put them**: one block for each line of
  the file, at the editor's sizes, with the air between two blocks that
  `livePreview/rhythm.ts` gives them, and the details line under the title.
  What the app draws another way (a page, a drawing, a sheet) gets the
  bars alone, and a picture or a diagram inside a note gets an empty box, so
  the text under one of those can still move once.
- **The app keeps its side still too.** Its details line keeps its height when
  it is empty ([quiet note page](./quiet-note-page.md)), so what only the app
  knows, such as who changed the note last, joins it without moving the text,
  and somebody who has scrolled is kept at their line (`noteReaderHandoff`,
  `handOver`).
- **A copy that gives up keeps its bars** until the app's are there and nothing
  is loading under them: for at most six seconds of the app's grey lines, and
  ten seconds with no app at all. Taking them away as soon as the app's frame
  mounted showed bars, then grey lines with no bar, then bars again.
  They go at once if the app has gone to another page, and somebody whose
  sign-in cannot be renewed is let through to the sign-in page at once.
- **The bars' icons are the app's own drawings**, box for box, held to
  `design/components/icons` by a test. Redrawn by eye they moved by one to four
  points at the hand-over.
- **The editor reads a note's opening to the end before it draws it**
  (`livePreview/parseOpening.ts`). CodeMirror gives its grammar 20ms, which a
  page still starting spends on nothing: the note was drawn as raw Markdown and
  every line moved up to a second later.
- **The reader mints for a console instance of its own** and hands that to the
  app with the grant. A grant minted with no instance is cancelled by the next
  one with none, and the app's activity poll asks for one as it starts, so the
  reader's read was refused and the copy never showed.

The scripts can import nothing, so their numbers and rules are a copy.
`__tests__/noteReaderPage.test.ts` holds the numbers to the design tokens and
the details to `chipModel.ts`, and `__tests__/livePreview/noteReaderRhythm.test.ts`
compares the air and the list indents with the editor's on the same notes: a
redesign of the bars or the editor fails there until the copy follows it.

Reversing it: `noteReaderPage.test.ts` fails when a measure, a colour or the
layout rule drifts, `noteReaderRhythm.test.ts` when a gap does,
`noteReaderHandoff.test.ts` when the scroll is dropped,
`infra/router/src/noteReaderRenewal.test.ts` when the instance or the wait for
the app's bars is, and
`infra/router/src/noteReaderText.test.ts` when a line of the note stops being a
line, or a note's own HTML gets through.

### A note about to be typed in is drawn that way from the start (2026-12-24)

A note this person may write opens read-only until its shared document arrives,
because a keystroke before then belongs to nothing. It used to be *drawn* as a
reader's until then too, and a second later the page moved: a csv block gained
its handles (49 px), the tip appeared under a long table (50 px), a table with
empty cells changed height on a phone (24 px), and a form gave way to its source.

So there are two questions now, and code in the editor has to pick one:

- **May this be written?** `state.readOnly`. Every write, every cell that takes
  a caret, every plan. Nothing about this moved.
- **What shape is it drawn in?** `drawnForTyping(state)`
  (`livePreview/typingSoon.ts`), which is also true while typing is on its way.

A reader, reading mode, a note in the trash and an encrypted one are not on
their way to anything and are drawn as they always were. The phone app's editor
is not told yet, so it still redraws once. `typingSoon.test.ts` compares the two
drawings and holds that nothing can be typed into the first.

### A note's name is placed before the first frame, not after it (2026-12-24)

A note with no `# Heading` of its own has its name drawn by React over the
editor's column, and where it starts comes from the column's measured width
(`noteGutterFor(docWidth)`). That width came from `onLayout` alone, which on
the web answers after the paint, and the editor is keyed by the note's path, so
it started again from zero with every note opened. Each note therefore drew its
name once at the far left of the pane and moved it into the column a frame
later. On a wide window that is a jump of a couple of hundred points, and it
was reported from a screen recording.

`useDocWidth` now also reads the column's box in a layout effect, which runs
before that first paint. `onLayout` still keeps the width right afterwards and
is still the only source on native. `notePage.spec.ts` keeps every frame's
answer from before the page draws anything and holds that there is only one.

### A saved note can choose its tab and Home Screen icon

Put `favicon: weekly.png` between the opening frontmatter fences of a
Markdown note. Use a stored workspace picture, or attach a square PNG with
that name in the same `write_note` call. The writer replaces the name with
the stored filename and leaves the body alone. No website publish is needed.

The console loads the picture through the open note's image reader after
save. A missing or unreadable picture falls back to **Set icon** and then
the Context icon. This leaves the file tree, workspace icon and link preview
alone. A late download must never change the next tab icon. The checks are
in `consoleIcon.test.ts` and `uploadedImages.test.mjs`.

### Typing by hand is held to what the page draws (2026-12-30)

Bullets, checkboxes and numbers are drawn, never shown as their Markdown, so a
key has to act on the thing somebody sees. `files/writing/writingKeys.ts` is
the one place that decides it, ahead of the Markdown package's own keys:

- **Enter on an empty item leaves it**, one level at a time, and never makes a
  list loose. Leaving a quote or a callout takes one Enter on an empty line.
- **The caret stays in the words.** Home, a click or an arrow stops after the
  marker, and Backspace there steps the item out, then makes it plain text.
- **An item moves with what is inside it**, and numbers close up after any
  edit. A list written `1. 1. 1.` is left as it is.
- **A list or quote button acts on every line picked**, not only the one with
  the caret. This reverses the earlier rule; headings stay one line.
- **A line at the margin under a list has left the list.** CommonMark would
  carry it on inside the last item, so whatever was typed after a list was
  drawn in it. `listUnderTextGrammar.ts` ends the list there, as the share page
  already did, and `public/note-reader-text.js` agrees. A wrapped line with any
  indent of its own still belongs to its item, and no note is rewritten.

`writingKeys.test.ts` holds each of these, and `noteReaderRhythm.test.ts` holds
the page's quick copy to the editor.

Bold, links and the rest are hidden marks, so the same goes for them while Show
Markdown is off:

- **An edit takes the letters on screen** (`writing/keepStyles.ts`). A mark goes
  only with all of its words. Where what is left would not read as Markdown, the
  formatting the edit touched is written again from its letters, and the rest of
  the paragraph keeps the marks it has. Deleted as characters, three selections
  in four that crossed formatting left stray stars.
- **Bold, `**` and `==` round any selection do what was asked or nothing**
  (`markerToggle.ts`, `writing/inlineStyles.ts`), a paragraph or a table at a time
  included. The result is read back before it is written.
- **The caret at the end of a link is outside it**, and an arrow never stops on
  a mark (`writing/caretPlace.ts`). At the end of a bold word somebody came back
  to, a letter is bold and a space is not.
- **`[[` closes itself**, and `]`, Enter and Tab go past the end
  (`writing/linkTyping.ts`). A list of notes that is open takes Enter and Tab first.
- **`/` at the start of a line's words offers what the line can be**
  (`writing/slashMenu.ts`), as the empty note has always said. What the line
  already is is left out. It is the editor's one list, drawn as the app's menu
  (`completionList.ts`), and so are notes, emoji and forms.
- **Enter inside bold words or a link leaves both halves what they were**, and
  is one step to undo with whatever it replaced.

`writingMarks.test.ts` holds each, and `writingSessions.test.ts` writes at random
by a fixed seed and checks the words and the caret after every edit. Break any of
these and it fails within a few hundred edits.
