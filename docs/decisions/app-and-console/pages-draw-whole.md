# A page is drawn whole, and the SDK decides when (2027-01-02)

Seyi, after Home redrew itself several times on a switch of workspace: "im
hoping not to do patch work, but actually change the sdk so that these jumpy
views are not possible".

The SDK gave apps their buttons, rows and reads, and nothing that said when a
page may draw. Each page decided that from whatever had arrived, in its own
way: 137 places in 93 files on this date. A list not answered yet looked empty,
parts landed one at a time, and one workspace's rows stood in for another's.

- **`<Page>` in `@context/sdk/page` is the one way to draw a page.** The page
  says what it needs, and its drawing is a function run only with all of it. It
  has no way to ask whether something came, so it has no half-loaded state.
- **Not answered, none and refused are three different things**, and a page
  can't mistake one for another.
- **The page before stays** for a second and then the # is drawn (UI guide,
  section 7). Newer answers are drawn together. Coming back waits for nothing.
- **No page may add a loading state of its own.** `scripts/sdk-pages.mjs` counts
  those left in each file, and the count only goes down. Home came first. Folder
  pages, notes, Organization, Mail and Bots follow, one at a time.

## The SDK also decides how it moves

Seyi, the same day: the SDK "needs to be opinionated on how data is loaded",
displayed and animated, and should "use the animation guide we already have"
(UI guide, section 6, approved Dec 24, 2026).

Much of that guide ran only in a browser. In the phone's app a block that grew
jumped, a closing row was gone in one frame, a pushed page slid up from the
bottom, and a row eased on another curve.

- **An app says what changed, never how it moves.** `Page` arrives, `Reveal`
  is something that comes or goes and `Settle` a block that changes height. The
  curve and the speeds are the host's, and no prop sets them.
- **The phone's app and the browser move alike.** A pushed page comes from the
  right, and one with Close fades in rising 12.
- **A page slides in on the frame it is first drawn.** The slide used to run
  over an empty screen and the page popped in after it. Past a second the page
  is simply there.
- **No screen may move something by hand.** `check-hand-set-styles.mjs` counts
  those left (`motion`), file by file, and the count only goes down.

A height is eased by the app's own thread, as the native driver takes none, so
a busy moment can drop frames of it.

Fixing each page by hand was the other choice. It was tried on Home first, and
three reviews each found another way for it to draw twice.

It does not make a slow answer fast, and a page not yet moved is not covered.
Reversing it puts each page back to deciding for itself. `sdkPage.test.ts`,
`nativeMotion.test.ts` and `sdkPages.test.mjs` fail.
