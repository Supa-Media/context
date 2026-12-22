# 6. Motion

By Urkel, Dec 9, 2026. Approved Dec 9, 2026. The text of the [Context UI/UX guide](./README.md); its live mocks and review comments stay in the Context project `projects/context-ui-ux-guide/`, which leads this copy.

**Rule: motion only explains a change: something making room, a page arriving from the direction you went, a sheet rising from where it lives. One curve and two durations serve the whole app (`tokens/motion.ts`). Nothing moves for decoration, and reduced motion turns all of it off.** **Call 6, picked by Sayo (Dec 8): B, quiet, plus the pencil draws itself.**

## The numbers

```csv
What,Duration,Curve,Component
"A row, notice or panel appearing or going (it makes room, it never pops)",200,"cubic-bezier(0.2, 0, 0, 1)",Reveal; Settle for a block that grows
"A list item that just arrived (not the first load)",200,same,useArrivals
"A page change: deeper slides in from the right, back from the left",280,same,PageSlide
"A switch, a segmented control, hover and press",200 or less,same,"Switch, Button"
"A dialog or menu arriving (menus open from their button)",200,same,"Dialog, Menu"
"The Undo line",stays 8 seconds,,Undo line
"The highlighter swiping behind a new pick (call 6 B; a pencil loop until 2026-12-22)",200,same,SwipeChoice
"A highlight or status mark swiping on, left to right",280,same,"SketchMark (section 2)"
"The view switch underline moving to the new view",200,same,View switch
```

## Rules

- **Two speeds on one screen look like two bugs.** Use the tokens; a new duration is a finding. Found in code today: 140, 300, 320, 700, 800, 1400 and 1600 in places; each moves to a token or gets a written reason (a cast's playback, for one).
- **Start fast, settle soft.** The change answers at once and eases into place. No bounce, overshoot, wobble or spring.
- **Only the thing that changed moves.** The rest of the page holds still; a list never re-animates what was already there.
- **Never animate to stall.** No shimmer skeletons, no spinner that plays while the answer is already in hand. A pane stays quiet until it has an answer (section 7).
- **Reduced motion:** every animation becomes an instant change, through `useReducedMotion`. Nothing is lost when motion is off.
- **No looping motion** anywhere in the interface, except a live indicator (recording, someone typing).

## See it, and call 6

**B, picked:** the app moves quietly, and the pencil is the one place with a little life: a highlighter swipes behind the word you just picked, a highlight swipes on as you make it, and a status mark draws itself when the status changes.

## Sayo's motion picks (Dec 9)

Sayo said yes to seven moments where the pencil moves, and no to one. Each one plays once, on the thing that changed. Each is drawn live, with a Play button, in the mock in the Context project.

```csv
Moment,What moves,Total time,Sayo
"Checking off a step or task","The tick draws in, then a pencil line crosses the words out and they turn grey",360 ms (tick 160 then line 200),Yes
"Tex or an agent writing into a note","""Tex is writing"" shows, the words arrive one after another, then ""Tex is writing"" fades",Words 30 ms apart; fade 200 ms,Yes
"An empty page","The # draws itself stroke by stroke, then the words appear",360 ms # then 200 ms words,Yes
"A status changing","The old mark fades, the new mark draws in its colour: an underline on track, an amber swipe waiting, a red swipe blocked",120 ms fade then 280 ms draw,Yes
"Pressing the main button","It presses down 1px and lifts; subtle, now that buttons are regular (Sayo, 11:33 PM ET)",80 ms down and 120 ms up,Yes
"Archiving one note","Crossed out, slides away, the list closes up",Under 500 ms (line 140 + slide 160 + close 160),Yes
"Archiving several notes","No cross-out: they slide away together and the list closes up",360 ms (slide 200 + close 160),Yes
"Finishing a whole project","Its name is circled twice in green pencil",500 ms,Yes
"A new note","No sheet landing on a pile. The note just opens with the cursor ready",Instant,No
```

**Limits (Claude's suggestion, confirmed by Sayo 11:46 PM ET Dec 8):** each moment plays once and never loops; none of them blocks typing or tapping (you can press the next thing while it plays); a moment you trigger many times in a row gets faster (the fifth check-off in a minute skips the line and just greys); with reduced motion every one is an instant change.

