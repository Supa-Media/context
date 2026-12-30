# The front door is three landing pages under test

_Page a was replaced by the Tex page on 2026-10-18, by the notes page on
2026-10-21, by the blue scrolling page on 2026-12-27, then by today's homepage
on 2026-12-30; see its entry below._

_Decided 2026-10-11, by the owner, replacing the five pages of 2026-10-09:
"a more simple design for the landing page similar to thebrowser.company and
instinct.com … root (/a) being the simple version, /b being the map variant
and /c being the variant where the landing page was the app shell. I'm going
to run ads on the 3 variants so make sure I can track where the sign ups are
coming from."_

`/` with no `?page=` is landing page **a**, and `/a` to `/c` are the three
versions (`features/landing`). Every page of the website is still the
console's frame in visitor mode ([the homepage is the console's
frame](../websites.md#the-homepage-is-the-consoles-frame-never-a-copy-of-it)),
at `/?page=…` (which `/pricing` and the other clean addresses redirect to),
and a cast preview (`/#cast-preview=…`) and the cast studio's stage are
recordings of it, so `landingFor` (`features/landing/route.ts`) answers null
for all of them.

- **a is "Less chaos." on shelves** (approved by Dev2, 2026-12-30, replacing
  the blue page of 2026-12-27, whose scroll-driven animation was "super
  annoying to scroll" and whose people were made up). The app's own drawings
  stand on two shelves about a real note; then meetings, sheets, and people and
  AI in one note, each a place with a drawn floor and a torn edge
  (`ShelfPage.web.tsx`, `shelfScene.ts`, `shelfInk.ts`). Earlier looks were
  turned down: an app window with tabs, a mess that tidies into nothing, and
  painted ink among them, because "our style" is the app's drawings on paper.
- **No new drawing.** Every object is an icon from `contextIcons/drawings.ts`
  or Tex from `texFigure.cjs`, coloured in. Only the shelf lines, the tape and
  the torn edges are the page's own ("never ever ever in your life hand draw
  something unless it doesn't exist", Dev2, 2026-12-29).
- **One opening, then an ordinary page.** Once a visit, a tangle settles into
  Tex on the shelf in under two seconds; any key, tap or scroll ends it at
  once, and under reduce motion it never runs. Scrolling moves nothing.
- **Its pictures are the real app, and nobody in them has a name.** They are in
  `public/static/home/` and do not change when the console does, so a change
  to how a note, a meeting or a sheet looks takes new ones. The words are ours,
  from the site's own pages, never invented customers.
- **The note demo is a recording of the cast below**, played by the console's
  own editor (`#cast-preview=`), 14 seconds after its pauses are cut. It plays
  once when it comes into view, with a button to stop it and play it again.
  Tex is the agent in it because the app calls an unnamed one "An agent".
- **Nothing about search engines or agents is on the page.** The four questions
  and the line of agent links were taken off as slop. How to connect an agent
  is on `/agents`, `/claude`, the guides and `/llms.txt`, and in the block the
  Worker puts in the HTML (`agentFront.ts`). Ask before adding a line to the
  page for search.
- **a's sign-up asks for an email, twice.** `InlineSignUp` opens the page and
  closes it, with the sign-in page's rules; each later step opens on a sheet
  of paper over the page. Its field is never drawn under 16px on a phone, where an
  iPhone would zoom the page. Rows recorded as `a` before 2026-12-30 saw the
  blue page, before 2026-12-27 the notes page, before 2026-10-21 the Tex page,
  and before 2026-10-18 the page of prose and its graph.

````markdown
# free, you cheapo

context is free right now. no plans, no card, nothing to upgrade to.

- no note limit
- meeting notes and summaries
- one workspace for however many people join (looking at you notion)

```cast
pace: lively
keyboard: off
Tex comments on "free, you cheapo": hey, this seems a little unprofessional. maybe tone it down?
wait 1s
@you replies: eh, I don't really care
wait 1s
@you resolves
@teammate adds a line below: - clearer skin
wait 1s
Tex comments on "clearer skin": we cannot promise this.
wait 1s
@teammate replies: it's obviously a joke
wait 4s
```
````

- **b is the page `/` showed until 2026-10-11, unchanged** ("b/ should be the
  current default page"): tab.bot's shape in our colours, the live map behind
  "Less chaos", the real editor playing a demo, the prose, and the sign-up
  card (`variants.web.tsx`; its classes keep their old `lp-a-` names).
- **c is the shell itself.** "The landing page was the app shell" means the
  console's frame in visitor mode, drawn by `HomeShell`, not a picture of it.
  It differs from `/?page=index` only in being counted as page c.
- **The map and the editor are the real engines, the data is a labelled
  demo.** b draws the console's live map engine with made-up workspaces,
  people, AIs and notes (`demoMap.ts`), and under it the homepage's own shell
  plays a made-up scene in an iframe (`LandingEditor.web.tsx`,
  `editorScene.ts`), each saying "demo". Never a screenshot: they change when
  the console does.
- **No claim the product cannot keep.** The clients listed are the ones
  `plugins/context` installs, and the texting and download lines are what
  ships today.
- **The sign-up is the sign-in page's own, phone first.** `LandingSignUp` is
  `PhoneSignInForm` with "Use email instead" swapping in the homepage's
  `JoinCard`; it has no copy of its own.
- **The waitlist records the page and the ad.** The first landing page a
  browser session sees (`features/auth/landingPage.ts`) and the first UTM
  parameters it arrived with (`features/auth/adCampaign.ts`) are sent with
  the join, by phone or email. The server stores them only on a new row:
  the page only when it is one of `a`–`c` (`landingPageOf`), the campaign
  trimmed, stripped of control characters and capped per field
  (`adCampaignOf`, `packages/shared`), so nothing a stranger types reaches
  the table unbounded. Admin's Waitlist tab shows each row's page and ad, a
  "Joined from" count per page and a "From ads" count per page and ad. Rows
  from before 2026-10-11 keep their old letter, and `a`–`c` before that date
  were the earlier designs.
- **A phone sign-up is an ad conversion too.** A phone join returns the same
  conversion id an email join does, and the page fires the X and Meta
  sign-up events with it, so an ad counts the form these pages lead with.
  The server-side conversion APIs still hash an email only, so a phone join
  is reported from the browser alone.
- **Retired letters go home.** `/d` and `/e` redirect to `/`, so an old ad
  or link never lands on "Nothing here".
- **Single letters are free for this.** Handles are at least two characters
  (`NAME_MIN_LENGTH`), so `/a` to `/e` can never be somebody's website.

Test: `apps/mobile/__tests__/landingRoute.test.ts` and `landingPages.test.ts`
(which address is which page, and how a campaign is read and cleaned),
`shelfLanding.test.ts` (a's words, pictures and drawings),
`landingEditorScene.test.ts` (b's editor scene), `landingInlineSignUp.test.ts`
(a's sign-up), `chaosFigure.test.ts` (Tex), `adCampaign.test.ts`,
`loginScreen.test.ts` (a phone join fires both pixels),
`adminWaitlistRender.test.ts`, the waitlist tests in
`apps/convex/__tests__/waitlist.test.ts` and `phoneSignIn.test.ts`, and
`e2e/webkit/landingPages.spec.ts` (a's parts, opening and note demo, its sign-up
in the first screen of a laptop and a phone,
b is the old page with its map and editor, c is the shell, retired letters go home).
