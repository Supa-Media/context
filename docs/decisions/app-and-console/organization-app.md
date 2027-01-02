# App and console: the Organization app

## One chart, areas as pills, and changes kept back until Publish (2026-12-25)

Seyi, 2026-12-25, over a clickable mock that was reviewed seven times that day and then approved ("go ahead and implement
this end to end"). The Organization app is a full page of its own at `/org/<workspace>`, on the right rail under Agent
Mail and in the phone's Work tab ([phone-shell](./phone-shell.md#home-mail-work-and-profile-2026-12-27)). `?org=1` opens it. It replaces the page that address used to open; the
organization folder's own page (`files/OrganizationBrowserPage.tsx`) is unchanged.

- **One chart, not a view per question.** Areas and People were views of their own in earlier rounds and read as clutter.
  They are folded into the chart: each position's card carries the areas it runs. The checkboxes on the left say how much
  each card shows, so the simplest chart and the fullest are the same picture. The only other view is the Office: the same
  people on a flat floor plan, with their pictures and what waits on them.
- **An area is a pill on masking tape**, `Growth · 8/10 New`: the tape is the guide's tag. The ring on it says how the
  area's main metric stands. This is an exception to the guide's rule that status is an icon and words
  ([icons and marks](../../design/ui-guide/2-icons-and-marks.md)); the words are in the key and for a screen reader.
  The key also offers **Color**, which tints the tape green or amber in place of the ring. That is a tinted tag, which
  the guide otherwise forbids; it is in the approved mock and is never what the app opens with.
- **An area has one main metric and any number of supporting ones.** The first line of `metrics:` is the main one. A metric
  note may say `short:`, the word it goes by on a pill. A metric has no holder of its own: whoever runs the area answers
  for its metrics, so the setup form has no "Held by". Nor has
  it "When it is off target": nothing reads such a line yet, and what waits is asked of the holder from the panel.
- **The notes stay the source of truth** ([org-chart-is-the-notes](../identity-and-access/org-chart-is-the-notes.md)).
  The tables the chart is answered from are a copy that changes with the notes. A change is kept back in the page, shown at once and undoable, until
  Publish writes the difference, one write for each note (`packages/organization/screens/app/publishPlan.ts`). Every write is one an agent can make
  the same way: a line of a position's, an area's or a metric's note, or a folder moved.
- **Deleting an area never deletes a note.** Its `about.md` says `area: false` and gives up its position. What was inside
  moves up a level, or leaves the chart with it. A removed position's folder goes to the trash.
- **`order:`** in a position's or area's note is its place beside the others. Nothing but the drawing reads it.
- **Publishing stops at the first write that fails** and says how far it got. Publish goes on from there; it never writes
  a step twice, finds one whose answer was lost already done, and writes over somebody else's change only when pressed
  again after saying so. An area's note is checked by what its own lines said, so a colleague's words in it stop nothing.
- **What could not be published is refused when it is made**: a folder name that is taken on disk, even by an area just
  renamed or deleted in the same draft, a line a note can't hold, two metrics of one name in an area.
- **The draft outlives the page.** It is kept in memory for each workspace (`packages/organization/screens/app/draft.ts`), so opening a note or Mail
  loses nothing; a reload asks first, and signing out forgets it.
- **Two presses on a card rename it there** (Seyi, 2026-12-25: "I should be able to double click to quickly rename a
  position"). They used to pick its team, which the list on the left and the panel's "Only this team" do. A position is
  removed from its panel as well as its menu, and where it can't be, the panel says why.
- **A press on the chart never moves it** (2026-12-25: "the animations shifts the positions of the entire chart when
  clicking on roles and thats jarring"). It used to glide sideways to bring the pressed card out from behind the panel.
  Only a position asked for from the list or a search, or one being renamed, is brought into sight. Folding a team keeps
  its card where it was pressed and at the same size while the chart still fits, and in its own place in the row.
- **Nothing that arrives moves the chart** (Seyi, 2026-12-26: "the page regressed to the weird animations that move the
  org chart around"). A card's lines were settled by its numbers, which come seconds after the chart and again every
  five minutes, so up to 21 cards slid as they came. A card now keeps the room a number is likely to need, from its
  target (`likelyNumber`), and a longer one drops the metric's short name, then shortens the area's. The phone's
  list settles its lines the same way. Cards slide only for what the reader does here: fold, filter, edit or resize. A change somebody else makes is drawn at once, in its place.
- **A press draws one card, not the chart** (Seyi, 2026-12-25: "this page is super slow now, slow to move around and
  click through"). The app shares one context, which changes with every press, so all the cards and the list on the left
  were drawn again each time, and each worked its numbers out again. They now read a context of their own that changes
  only with what they show (`chart/still.tsx`), and a reading is worked out once for what was read. While the paper
  moves it is a layer of its own. `orgAppChartView.test.ts` counts what a press draws.
- **Numbers are drawn from the last readings while new ones are asked for**, and asked for again every five minutes while
  the page is looked at (Seyi, 2026-12-25; `areas/keptReadings.ts`, `useReadAgain.ts`, which the Areas page shares). They
  are kept in memory only, for each workspace, and signing out forgets them. Most sheets are synced once an hour, so a
  number is as new as its sheet.
- **The gateway says where the Areas folder is** (`areasRoot` on the chart). The app learns a folder's job from its
  parent's listing, so Areas kept inside a folder nobody had opened was read as `areas`: every position had no area, and
  none that ran one could be removed.
- **What waits** is the live office's read, added up per holder: a holder has one pile, whichever of their positions it came
  through. `oldestAt`, when the oldest open ask was asked, counts only asks in notes the reader may open, as every count
  there does. Busy is twice what is usual here.
- **What waits is every open ask, not only what was asked of a position** (Seyi, 2026-12-26: "are we showing properly the
  number of asks/obligations?"). The read counted `ws_obligations` alone, so a bot asked by its own name, or given a
  project, looked free: one with 19 asks sat in the break room. It now adds the obligation log's open asks, each once
  (`apps/mcp/src/workspaceStore/orgOwed.js`, `orgLive.test.mjs`). The break room is for whoever has nothing waiting and
  is not at work: a bot that read, answered or closed something in the last half hour stays at its desk.
- **An envelope is one message, flown once, a minute after it was sent** (Seyi, 2026-12-26: "are the mail animations here
  realtime/legit? can I replay?"). The office is read once a minute, so it plays the minute before. It used to loop the
  day's newest few, which looked live and was not. **Replay** plays the last 24 hours, or any of the last 29 days, from
  the same read with a window: piles grow and shrink as asks were opened and answered, and everyone
  stays where they sit now. The chart, the cards and the list on the left stay today's, and the strip says so. At most ten envelopes are in
  the air at once, so a busy hour of a replay does not draw them all; the piles count every ask.
- **The office reads little, and writes nothing** (Seyi, 2026-12-26: "make sure you arent blowing up the DO with a crazy
  amount of row reads or writes"). A refresh read about 70,000 rows, most of them every line ever written about a bot, to
  find when each last did something. Each bot's last act is now one look at an index, the week's answered count is kept for
  ten minutes, and a tab nobody is looking at does not ask. A replay steps through check-ins a row at a time, and a day is
  asked for once it has stayed picked. `apps/mcp/test/requestRows.workerd.test.mjs` holds both to a number of rows in a
  workspace as big as a busy real one.

**What a simplification would cost:** saving each drag as it happens would move people between teams, in notes every bot
reads, by accident. Trashing a deleted area's folder would delete the work inside it.

**The tests that fail:** `apps/mobile/__tests__/apps/organization/orgAppModel.test.ts` (what each change does, and exactly what Publish
writes), `orgAppPublish.test.ts` (the same writes run over notes in
memory, with other people's changes and lost answers), `orgAppChartPlan.test.ts` (nothing overlaps, nobody is missing), `orgAppPanel.test.ts`, `orgAppSide.test.ts`,
`orgAppOfficePlan.test.ts`, `orgAppOfficeView.test.ts`, `orgAppAreasRoot.test.ts` (Areas inside another folder),
`keptMetricReadings.test.ts`, and `apps/mcp/test/orgLive.test.mjs`.

## Projects on the chart (2026-12-26)

Seyi, 2026-12-26: "can you add projects to the org chart as well?", then a yes to a drawing with two boxes on the left,
Projects and Project names, both off at first.

- **A project is its assignee's.** One being worked on with no `assignee:` is its first builder's, then its owner's, the
  same ladder a bot's check-in uses (`ownedProjects.js`), so the chart and the check-in agree. The chart keeps no count
  of its own. Finished, parked, paused and backlog projects are nobody's work now, so they are left out.
- **One line a card, or up to five names.** The line says how many and how many are started. With names on, a card lists
  the five most urgent and "3 more"; the panel lists all of them with their state, in the Projects page's own words. A
  holder of several positions has one pile, so it is on the first of them and the others say which.
- **With Projects on, everybody is drawn.** Somebody with projects and no area would otherwise be folded into "4 others".
- **One read.** The project index answers every project at once (`loadProjects`), as the app opens and at most once a
  minute after a change. No project's own note is opened.
- **News still moves nothing.** The line is there before the count comes. While names are shown, projects that would
  make a card taller or shorter wait until the reader changes what is shown (`sameProjectLines`).
- **An index that could not be read says so**, and the panel offers Try again. It never reads as "No projects".

`orgAppProjects.test.ts` holds whose is whose, and `orgAppChartView.test.ts` that nothing moves.
