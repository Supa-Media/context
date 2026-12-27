# The front door is three landing pages under test

_Page a was replaced by the Tex page on 2026-10-18, by the notes page on
2026-10-21, then by today's homepage on 2026-12-27; see its entry below._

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

- **a is one blue page that scrolls through what Context does** (decided by
  the owner, 2026-12-27: "lets go with this for now", replacing the notes page
  of 2026-10-21 and its headline). It is made of the logo's square: a screen
  breaks into squares, the squares write the next part's hand-drawn icon, and
  the icon breaks into the next screen (`StoryPage.web.tsx`,
  `storyStage.ts`, `storySquares.ts`). Seven parts, each headed by the thing
  itself ("Record your meetings."), because the owner found clever lines and a
  running story hard to follow. AI is one part near the end and names no tool
  first ("it connects to basically any ai tool"). No agent characters.
- **Its motion is the app's.** Flat squares, the app's icons and its live map,
  one soft curve, no 3D, glow or bounce: a glossier version was turned down
  because it "doesnt match the app aesthetic". Scrolling is the only clock but
  for the opening, the bars of sound and the map, and a page nobody is
  scrolling draws nothing. The squares are one WebGL draw; without WebGL 2 the
  pictures fade in, and under reduce motion each part is simply shown.
- **Its screens are pictures of the real app**, with made-up notes, in
  `public/assets/home-1/`, as the owner approved them. They do not change when the
  console does, so a change to how a note, a sheet, sharing, search or the
  recorder looks takes new ones, in a new folder (`home-2`), since the offline
  shell keeps files under `/assets/` for good. The footer says the people and notes are
  examples.
- **a's sign-up asks for an email, twice.** `InlineSignUp` opens the page and
  closes it, with the sign-in page's rules; each later step opens on a sheet
  of paper over the page. Its field is never drawn under 16px on a phone, where an
  iPhone would zoom the page. Rows recorded as `a` before 2026-12-27 saw the
  notes page, before 2026-10-21 the Tex page, and before 2026-10-18 the page
  of prose and its graph.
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
`storyLanding.test.ts` (a's words, pictures and boards),
`landingEditorScene.test.ts` (b's editor scene), `landingInlineSignUp.test.ts`
(a's sign-up), `chaosFigure.test.ts` (Tex), `adCampaign.test.ts`,
`loginScreen.test.ts` (a phone join fires both pixels),
`adminWaitlistRender.test.ts`, the waitlist tests in
`apps/convex/__tests__/waitlist.test.ts` and `phoneSignIn.test.ts`, and
`e2e/webkit/landingPages.spec.ts` (a shows each part as it scrolls, its sign-up
is in the first screen of a laptop and a phone,
b is the old page with its map and editor, c is the shell, retired letters go home).
