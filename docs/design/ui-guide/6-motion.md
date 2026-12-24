# 6. Motion

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The speeds, and the rules for pages, popups and swipes, were revised on Dec 24, 2026 and approved by Dev that day (on the playable mock "Context motion": "slow motion needs to be the real speed", then "go ahead"). The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in `resources/design/ui-guide/` in Context, which leads this copy.

**Rule: motion only explains a change: something making room, a page arriving from the direction you went, a menu opening from its button. One curve and three speeds serve the whole app (`tokens/motion.ts`). Nothing moves for decoration, and reduced motion turns all of it off.** **Call 6, picked by Sayo (Dec 8): B, quiet, plus the pencil draws itself.**

## The three speeds

The speed says how far the change is from your finger.

```csv
Speed,Token,It means,Used for
600 ms,quickMs,Under your finger,"A press, a hover, a tick; a menu, question or Undo line leaving"
1000 ms,layoutMs,Changes or makes room,"A row, notice or panel arriving or going; a menu or question arriving; a switch; a pick; a page on a computer; a page with Close"
1400 ms,crossMs,Crosses the screen,"A page on a phone; a status mark drawing on"
```

One curve for all three: `cubic-bezier(0.2, 0, 0, 1)`. It starts fast and settles soft.

## The numbers

```csv
What,Arrives,Leaves,Component
"Press, hover, a tick",600,600,"Button, CheckBox"
"Switch, pick, tab",1000,,"Switch, SwipeChoice, ViewSwitch"
"A row, notice or panel making room (it never pops)",1000,1000,"Reveal; Settle for a block that grows; useArrivals and useDepartures for a list"
"Menu, question, the Undo line",1000,600,"Menu, Dialog, Toast, UndoLine"
"A page with Close","1000, rising 12",600,"PageModal, Overlay"
"A page on a phone, deeper or back","1400, a third of the screen",At once,"PageSlide, PushedPage"
"The same on a computer","1000, a nudge of 24",At once,PageSlide
"A cross-out","1000 on a task, 600 on a row being archived",At once,
"A status mark or highlight swiping on, left to right",1400,600,"SketchMark, HereMark"
"A back swipe or a dragged row",Follows the finger,Settles in 1000,
"Waiting","Quiet for 1 second, then the # (section 7)",At once,Loading
"The Undo line",Stays 8 seconds,,UndoLine
"Something live: dots while somebody types",Its own beat (300),,"The only motion that loops"
```

## Pages

- **On a phone, deeper comes from the right and back comes from the left.** A third of the screen, at the slowest speed. Only the arriving page moves.
- **A page with Close fades in where it is,** rising 12. It never slides up from the bottom (section 5, call 9 A).
- **On a computer a page fades in with a small nudge** (24) at the middle speed: a third of a wide window is a long way to throw a page of text. A side panel makes room at the same speed.
- **A tab changes its list at once.** Only the highlighter moves.

## Popups

- **A menu opens from its button:** from that corner, 0.94 to full size. On a phone the page behind it dims.
- **A question rises a little (8) as the page dims.** On a computer the whole window dims, sidebar included.
- **They leave faster than they arrive** (600 after 1000): the person has already decided. A menu leaves at once when one of its items is chosen, so what follows arrives alone.
- **The app does not wait for a popup to leave.** The real one is gone the moment it is closed; what fades is a copy that takes no press (`leaveBehind`).
- **The Undo line rises 8** and stays 8 seconds.

## Swipes

- **A back swipe follows the finger.** Let go past 40% of the width, or flick, and the page goes back; otherwise it returns. Either way it settles at the middle speed.
- **A held row lifts** (depth, not a border) and follows the finger. The others make room at the middle speed.

## Rules

- **A fourth speed is a finding.** Two things that ease at different speeds on one screen look like two bugs. Use the tokens; a cast's playback keeps the pace it was recorded at, and says so where it does.
- **Start fast, settle soft.** The change answers at once and eases into place. No bounce, overshoot, wobble or spring.
- **Only the thing that changed moves.** The rest of the page holds still; a list never re-animates what was already there.
- **Never animate to stall.** No shimmer skeletons, no spinner that plays while the answer is already in hand. A pane stays quiet until it has an answer (section 7).
- **Reduced motion:** every animation becomes an instant change. A drag still follows the finger. Nothing is lost when motion is off. Something that moves as it arrives (a menu, the Undo line, a page) reads the answer the whole app shares, `useSharedReducedMotion`, so it knows on its first frame; `useReducedMotion` asks again per component and starts at reduced, which is right for a loop and too late for an arrival.
- **No looping motion** anywhere in the interface, except something live (recording, someone typing, a bot working, the # while a page loads).

## Not in the code yet (Dec 24, 2026)

Each line goes when its change lands.

- On iOS and Android a menu and a question arrive and leave with the platform's fade, and the Undo line leaves at once. In a browser they move as written above.
- A page with Close, and a page pushed on a phone, slide up from the bottom. A page on a computer changes at once.
- On a phone the top bar changes at once while the page under it slides in.
- A folder closing in the sidebar takes its rows away at once; opening it takes the middle speed.
- The back swipe jumps Home when the finger lifts; nothing follows it.
- A press, a switch, a pick, a tick, a cross-out, archiving and a status change do not move.
- Odd speeds: Tex's hand-back (1400, and 320 with a bounce), a tapback (a spring), the run card (700 and 800), the note placeholder (700), the map's live ring (1600).

## See it, and call 6

**B, picked:** the app moves quietly, and the highlighter is the one place with a little life: it swipes behind the word you just picked, and a highlight swipes on as you make it.

## Sayo's motion picks (Dec 9)

Sayo said yes to seven moments where the pencil moves, and no to one. Each one plays once, on the thing that changed. Each is drawn live, with a Play button, in the mock in the Context project. The times were revised on Dec 24 with the three speeds.

```csv
Moment,What moves,Time,Sayo
"Checking off a step or task","The tick draws in, then a pencil line crosses the words out and they turn grey",Tick 600 then line 1000,Yes
"Tex or an agent writing into a note","""Tex is writing"" shows, the words arrive one after another, then it becomes ""Tex""",Words 150 ms apart; the name 1000,Yes
"An empty page","The # draws itself stroke by stroke, then the words appear",The # then the words,Yes
"A status changing","The old icon and words fade, the new mark draws on",Fade 600 then mark 1400,Yes
"Pressing the main button","It presses down 1px and lifts; subtle, now that buttons are regular (Sayo, 11:33 PM ET)",600,Yes
"Archiving one note","Crossed out, then it slides away as the list closes up",Line 600 then 1000,Yes
"Archiving several notes","No cross-out: they slide away together and the list closes up",1000,Yes
"Finishing a whole project","Its name is circled twice in green pencil",1400,Yes
"A new note","No sheet landing on a pile. The note just opens with the cursor ready",Instant,No
```

**Limits (Claude's suggestion, confirmed by Sayo 11:46 PM ET Dec 8):** each moment plays once and never loops; none of them blocks typing or tapping (you can press the next thing while it plays); a moment you trigger many times in a row gets faster (the fifth check-off in a minute skips the line and just greys); with reduced motion every one is an instant change.
