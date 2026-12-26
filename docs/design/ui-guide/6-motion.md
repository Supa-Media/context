# 6. Motion

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The rules for pages, popups and swipes were added on Dec 24, 2026 and approved by Dev that day on the playable mock "Context motion" ("go ahead"). The speeds are the quick ones. For a few hours that day every one of them was five times as long, the mock's slow motion; Dev, at 11:18 AM ET: "with the slow motion speed i was really just talking about the highlights. not for every animation there". The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: motion only explains a change: something making room, a page arriving from the direction you went, a menu opening from its button. One curve and three quick speeds serve the whole app, and a highlight alone takes its time (`tokens/motion.ts`). Nothing moves for decoration, and reduced motion turns all of it off.** **Call 6, picked by Sayo (Dec 8): B, quiet, plus the pencil draws itself.**

## The three speeds

The speed says how far the change is from your finger.

```csv
Speed,Token,It means,Used for
120 ms,quickMs,Under your finger,"A press, a hover, a tick; a menu, question or Undo line leaving"
200 ms,layoutMs,Changes or makes room,"A row, notice or panel arriving or going; a menu or question arriving; a switch; a page on a computer; a page with Close"
280 ms,crossMs,Crosses the screen,"A page on a phone"
1000 ms,highlightMs,A highlight,"The highlighter swiping on behind what you picked. The one slow thing in the app (Dev, Dec 24)"
```

One curve for all of them: `cubic-bezier(0.2, 0, 0, 1)`. It starts fast and settles soft.

## The numbers

```csv
What,Arrives,Leaves,Component
"Press, hover, a tick",120,120,"Button, CheckBox"
"Switch",200,,Switch
"A row, notice or panel making room (it never pops)",200,200,"Reveal; Settle for a block that grows; useArrivals and useDepartures for a list; SideRoom for the panel at either side of the page"
"Menu, question, the Undo line",200,120,"Menu, Dialog, Toast, UndoLine"
"A page with Close","200, rising 12",120,"PageModal, Overlay (ArrivingPage)"
"A page on a phone, deeper or back","280, a third of the screen",At once,"PageSlide, PushedPage"
"The same on a computer","200, a nudge of 24",At once,PageSlide
"A cross-out","200 on a task, 120 on a row being archived",At once,CrossOut
"A highlight swiping on behind a pick, left to right",1000,At once,"HereMark; SketchBox behind a choice, a tab or a picked row (SwipeChoice, ViewSwitch, PickedName)"
"A status mark drawing on",280,120,"StatusWords, StatusIcon"
"A back swipe or a dragged row",Follows the finger,Settles in 200,
"Waiting","Quiet for 1 second, then the # (section 7)",At once,Loading
"The Undo line",Stays 8 seconds,,UndoLine
"Something live: dots while somebody types, a bot at work, the live map","Its own beat (300 a dot, 800 half a breath)",,"The only motion that loops"
```

## Pages

- **On a phone, deeper comes from the right and back comes from the left.** A third of the screen, at the slowest of the three speeds. Only the arriving page moves; the one it replaces is gone at once. A page pushed over the app (a bot's chat, `PushedPage`) arrives the same way, and so do the pages inside it (the bot's settings); going back, the page under it arrives from the left.
- **A page with Close fades in where it is,** rising 12, and fades away at the quick speed. It never slides up from the bottom (section 5, call 9 A). Settings is one (`Overlay`), and so is a task with its own way through (`PageModal`); both draw it with `ArrivingPage`.
- **Two pages of words are never on the screen together.** A page over the app covers it at once with its own ground, and only what is on the ground fades or moves. Closed half way down, it stays half way down as it goes.
- **Back is wherever you came from.** On a phone that is the page before (`phoneHistory`), on a computer the page behind the bar's Back (`computerHistory`), whatever opened it.
- **A window made wider or narrower is not a navigation.** A chat that moves from the phone's page to the side panel does not arrive again.
- **On a computer a page fades in with a small nudge** (24) at the middle speed: a third of a wide window is a long way to throw a page of text. A side panel makes room at the same speed; what is in it keeps its width, and the page moves off it.
- **In a browser the browser moves the page** (`element.animate`), on a phone and a computer alike. Its clock starts when the page is painted, so a note that is slow to draw still gets its whole slide, and nothing is left on the page afterwards, so a picture opened to fill the window still fills the window.
- **Settings' own pages arrive as pages do,** under a bar that stays: a section from the right, the list back from the left.
- **A tab changes its list at once.** Only the highlighter moves.
- **A page drawn without the file list takes the list away at once.** Opening or leaving one (Agent Mail) changes the page, the list and the tabs in the same frame, and the list doesn't slide. Hiding or showing the list by hand, or a side panel making room, still takes the middle speed. (Urkel, Dec 25, 2026, for SUPA-430)

## Popups

- **A menu opens from its button:** from that corner, 0.94 to full size. On a phone the page behind it dims.
- **A question rises a little (8) as the page dims.** On a computer the whole window dims, sidebar included.
- **They leave faster than they arrive** (120 after 200): the person has already decided. A menu leaves at once when one of its items is chosen, so what follows arrives alone.
- **The app does not wait for a popup to leave.** The real one is gone the moment it is closed; what fades is a copy that takes no press (`leaveBehind`).
- **The Undo line rises 8** and stays 8 seconds.

## Swipes

- **A back swipe follows the finger.** The page comes off to the right like a sheet of paper, its top bar with it, and Home comes up from the left under it, faint at first. Let go past 40% of the width, or flick, and the page goes; let go sooner, or flick back, and it returns. Either way it settles at the middle speed (`EdgeSwipeHome`).
- **Home is there when it lands.** It does not slide in as well: the swipe has already carried it into place. A page that cannot be left (a note that would not save) comes back, and says why.
- **A held row lifts** (depth, not a border) and follows the finger or the pointer: a copy of it on the menu's ground with the menu's shadow, a hair larger (`liftDragged`). Rows in the sidebar, rows and cards on a folder page all lift the same way.
- **The others make room at the middle speed,** where the list has an order (the sidebar): the rows it passes close up behind it and open a gap in front, its own height (`roomFor`). Into a folder, nothing moves and the folder is washed. Put down, it is in its place at once.

## Actions

- **A press answers under the finger,** the moment it lands, so a quick tap shows too. The main button gives by a pixel, and a hover washes in, both at the quick speed (`useQuickEase`).
- **A switch slides** as its track fills; the value has already changed when the knob sets off. **A tick is drawn** from its short end as its box fills.
- **The highlighter swipes on** behind what was just picked, in its own time, and the old one is gone at once. What was picked when the page opened is simply marked. In a palette, where the arrow keys move, the mark is there at once: it says where you are, not what you picked.
- **Checking off a task** draws the tick, then a line through the words as they grey. The fifth in a minute skips the line and only greys.
- **Archiving one note** draws a line through its name, then it slides off to the right as the list closes up. Several together slide away with no line. A move or a delete closes up where it was.
- **A status that changes** fades, icon and words together, and the new icon is drawn on. Words that change under the same status (a count, a time) are not a change of status.
- **Copy** draws a tick as its word turns to "Copied" (`CopiedTick`).
- **Only a change moves.** None of this plays as a page opens or a list scrolls.

## Rules

- **Another speed is a finding.** Two things that ease at different speeds on one screen look like two bugs. Use the tokens; a cast's playback keeps the pace it was recorded at, and says so where it does.
- **Start fast, settle soft.** The change answers at once and eases into place. No bounce, overshoot, wobble or spring.
- **Only the thing that changed moves.** The rest of the page holds still; a list never re-animates what was already there.
- **Never animate to stall.** No shimmer skeletons, no spinner that plays while the answer is already in hand. A pane stays quiet until it has an answer (section 7).
- **Reduced motion:** every animation becomes an instant change. A drag still follows the finger. Nothing is lost when motion is off. Something that moves as it arrives (a menu, the Undo line, a page) reads the answer the whole app shares, `useSharedReducedMotion`, which a browser gives on the first frame; `useReducedMotion` asks again per component and starts at reduced, which is right for a loop and too late for an arrival.
- **No looping motion** anywhere in the interface, except something live (recording, someone typing, a bot working, the # while a page loads).

## Not in the code yet (Dec 24, 2026)

Each line goes when its change lands.

- On iOS and Android a menu and a question arrive and leave with the platform's fade, and the Undo line leaves at once. A page with Close and a page pushed on a phone slide up from the bottom there, the platform's way. In a browser all of these move as written above.
- On a phone the top bar and the bottom bar change at once while the page between them slides in. So does the bar over settings. Under a back swipe the top bar goes with its page.
- The live map opens and closes at once. So does a page inside a settings section.
- A folder closing in the sidebar takes its rows away at once; opening it takes the middle speed.
- The map and Agent Mail are not swiped away. A card on a board inside a note is still the browser's own flat picture of it when dragged.
- On iOS and Android a press and a hover change at once, and a note archived from a list leaves with no line through it.
- A folder's row on a phone runs a thin line along its foot while the page is on its way (Dev2, Oct 16, 1100 a sweep); the mock is quiet for a second, then draws the #.
- A note archived in the sidebar loses its row at once; in a folder's list it is crossed out first. A step finished in a project's row of steps is crossed out at once.
- From Sayo's picks below: Tex writing into a note word by word, the empty page drawing its #, and a finished project circled in green.

## See it, and call 6

**B, picked:** the app moves quietly, and the highlighter is the one place with a little life: it swipes behind the word you just picked, and a highlight swipes on as you make it.

## Sayo's motion picks (Dec 9)

Sayo said yes to seven moments where the pencil moves, and no to one. Each one plays once, on the thing that changed. Each is drawn live, with a Play button, in the mock in the Context project. The times are on the three speeds (Dec 24).

```csv
Moment,What moves,Time,Sayo
"Checking off a step or task","The tick draws in, then a pencil line crosses the words out and they turn grey",Tick 120 then line 200,Yes
"Tex or an agent writing into a note","""Tex is writing"" shows, the words arrive one after another, then it becomes ""Tex""",Words 30 ms apart; the name 200,Yes
"An empty page","The # draws itself stroke by stroke, then the words appear",The # then the words,Yes
"A status changing","The old icon and words fade, the new mark draws on",Fade 120 then mark 280,Yes
"Pressing the main button","It presses down 1px and lifts; subtle, now that buttons are regular (Sayo, 11:33 PM ET)",120,Yes
"Archiving one note","Crossed out, then it slides away as the list closes up",Line 120 then 200,Yes
"Archiving several notes","No cross-out: they slide away together and the list closes up",200,Yes
"Finishing a whole project","Its name is circled twice in green pencil",280,Yes
"A new note","No sheet landing on a pile. The note just opens with the cursor ready",Instant,No
```

**Limits (Claude's suggestion, confirmed by Sayo 11:46 PM ET Dec 8):** each moment plays once and never loops; none of them blocks typing or tapping (you can press the next thing while it plays); a moment you trigger many times in a row gets faster (the fifth check-off in a minute skips the line and just greys); with reduced motion every one is an instant change.
