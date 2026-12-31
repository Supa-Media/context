# The phone as four tabs and two drawers

## Home, Mail, Work and Profile (2026-12-27)

Dev, on the iPhone app: "there is no way for me to see projects, organization page etc", then "let's change the tabs to
home, mail (Tex here), work, and profile" and "the organization page does not look at all like the desktop version". A
playable mock was approved at 2:15 AM ET. It changes these parts of what is under it:

- **Home** is the notes, as Notes was, and **Profile** is You. Only the names moved.
- **Tex is in Mail**, the first of its chats, and leads "Waiting on you" while it waits for a yes, which the count on
  Mail's tab says too. It is one page there, the same as on a computer, with everything ever said: the greeting, the
  cut between talks and the clock key went with the tab.
- **Work** is the Projects folder and the Organization app, under one bar whose top left says both and switches between
  them. It opens on whichever was last on screen. A workspace without one of them shows the other alone; with
  neither, there is no tab. Neither got an address of its own: they are the folder and `/org/<workspace>`, as before.
- **Organization is the computer's chart**: the same cards on the same paper, dragged with a finger and pinched, where a
  phone used to have a list of its own (`ChartTree`, deleted). It begins on the top position, large enough to read, and
  "Fit it all" shows the whole company. What stood at the left of the chart is a page behind the team's name, and a
  position opens as a page over the chart, which stays where it was. A card has no small button for its menu there: a
  thumb would press it unseen, and the page it opens has "Change it".
- **New makes what the page is for** ("the plus should do different things on the different pages though be smart").
  One thing is made at once: a project on Projects, a workspace on Profile. Several are a short menu titled New, on a
  tap: Note, CSV, Drawing and Meeting on Home; Message and Group in Mail; Position and Area on Organization. Nothing is behind a
  hold any more, and the key is gone for somebody who may make nothing there. A new folder and a photo stay in the ••• on Home.

**What a simplification would cost.** *A list in place of the chart* is what Dev said no to. *The New key's list kept in
`PhoneShell`* would have it know what each page may make: a page says so itself (`usePhoneWorkPage`), from the same
rights its own buttons use. *Reading the fingers on the app's own thread* drops frames on a chart of thirty cards, so
`usePaper.ts` moves it on the gesture thread, by the rules in `view.ts` that the browser's half uses.

**Held by:** `__tests__/phoneShell/work.test.ts`, `tabs.test.ts` (the New key), `orgAppPhone.test.ts`, and "on a phone" in
`orgAppChartPlan.test.ts`.

## Four tabs, a New key, and drawers either side of a note (2026-12-24)

*The tabs are now Home, Mail, Work and Profile, Tex is in Mail, and New is a tap and not a hold: see above.*

Dev2 asked for the phone to be rebuilt from the ground up as a cross of Obsidian's phone app and Claude's: a bar at the
bottom that moves between notes, mail and the account, the file tree a swipe away, and what is useful about a note a
swipe the other way. A playable mock of every screen was approved on 2026-12-24 ("simple always wins unless complexity
is actually needed"). This is that mock, built, with the second one Dev2 approved the same evening (9:14 PM ET,
"yes on changes"): Tex as a fourth tab, a menu beside Search, and glass where the bar was a solid pill.

**What it is.** For anybody signed in, a phone draws, in the iPhone and Android apps and in a browser:

- **A floating bar** of Notes, Mail, Tex and You in one piece of glass, with one round New key of the same glass beside
  it. The tab you are on is darker, never filled. It is on the four tabs only. An open note, a chat in Mail and Settings
  have nothing at their foot.
- **The New key** begins what the tab is for: a note, a message, a new talk with Tex. Held, it offers the rest: a folder,
  a meeting, a photo.
- **Notes**: pinned notes, then what you wrote, by day. Names and times only. Mail is not listed there (Dev, 2026-12-27:
  "for mobile can we not show mail notes"): a note in a folder's `mail/` and a project's `mail.md` are read in Mail, and
  one shows on Notes only while it is pinned (`isMail`, `home/inboxModel.ts`). The tidy that archives threads
  closed for a week is saved under the person's own name, which had put bots' mail at the top of the notes they wrote.
- **Three dots beside Search**, over Notes: a new folder, a meeting, a photo, the order of the list, picking several
  notes, the archive, and whether everything is saved. Picking puts a ring where each note's drawing was, and Move,
  Tags, Pin and Archive where the bar was.
- **Tex**: the person's one chat with Tex. It opens on the talk going on now (nothing quiet for an hour), or on a
  greeting with three things to ask. New clears it; the clock key brings back everything said before. A question of
  Tex's that still waits is shown however old it is.
- **The files, a swipe right** of Notes and of an open note: search, the whole tree, and the workspace at the foot.
- **Tex and Comments, a swipe left** of an open note, with a key for them at the top right beside •••.
- **Mail**: what waits on you first, then the chats. A chat is a page pushed over the list; a swipe right goes back. Tex is not in it, since
  Tex has a tab; where a person has no chat with Tex there are three tabs.
  Under what waits come the reader's pins, then their own sections, then the rest. A chat already named by what waits on
  you is not said twice, pinned ones included: it is back in its place once answered. Holding a chat opens what a
  computer's three dots do; the same menu is the ••• over an open chat and over its details, so nothing
  needs a hold (a chat with one topic opens on that topic, whose ••• is its own: the chat's is on its details).
- **You**: the workspaces, Shared with me, Settings and Help. Settings is a page pushed over it, with the same swipe back.
- **Search** is a full screen with its field at the top, and its last row makes a note called what was typed.

**No flag.** It was built behind a staff flag, `app.phone-shell`. Dev2 took the flag out before it merged (2026-12-24,
5:16 PM ET: "only staff use the mobile app so there is no need for the flag"). Where the shell is not drawn, the phone
is exactly what it was, because `PhoneShell` returns its children: a visitor, the demo,
and every screen of a fixture build but the shell's own, so the browser specs of the phone before it still drive that
phone.

**Where it keeps the app's own, and the mock draws otherwise.** Settings is the app's Settings with its own groups and
rows, named in the bar as a pushed page; the mock's shorter list in cards is not built. Tex and Comments switch with the
guide's `ViewSwitch`, where the mock draws a grey segmented control the guide rules out. A chat's message box and its
Mark done key are the app's. A row on Notes opens its note and has no hold menu: what can be done to a note is in the
note's own •••. The mock's list of past talks with Tex is one running chat here, because Tex keeps one, the same as the
person's texts. "Add a photo or file" is "Add a photo", because a note holds pictures and not files. Menus keep the
app's own hairlines and page wash.

**What the first design review found (2026-12-24), now rules.** Nothing sits only behind a swipe: a tap on the dimmed
page closes a drawer. A page pushed over a list slides in as well as out. One reply is open at a time in Comments, so
one Send. A tap beside a phone menu closes it and presses nothing under it (`TapShield`). The lists share one
title (34), one ground and one place for their top keys. Find in note has a bar for a finger: the field, the count and
three keys of 44.

**What the second found (2026-12-24), now rules.** Find in note is drawn below the top keys and outside the note
(`openFind`, `editorReach.ts`'s find place): a note's scroller is itself moved by the browser, so nothing inside it can
be pinned, and a bar in the note covered its title and then left the screen with it. While it is up the note starts
below it, the phone's Comment chip is held back, and closing it leaves no match selected and the caret out of the note.
The four tabs share the bar's width evenly. Every page that is not a note is on
the ground, chats included, and a page's keys sit in one place.

**What the third found (2026-12-24), now rules.** A thread being replied to is kept whole above the foot of the comments,
which a keyboard raises. In the phone's Mail an unread chat is its bold name alone, in Mail's search as in its list. On a
phone the Tex message box's own edge is its focus mark and its keys take a thumb past their edges. Search writes a
note's folder as the note's own line does.

**How it is built.** `features/console/phoneShell/` goes around the console's own frame and swaps three of its slots (the
top left, the top right and the bottom bar). Every page is still drawn by what drew it before, so a note, a chat and
Settings are not forked. The swipe's rules are numbers in `drag.ts`, shared by the browser (touch events writing
transforms straight onto the elements, never through a render) and the app (the gesture thread). A swipe never starts
while somebody is typing, on a selection, or on something that scrolls sideways itself.

**What it overturns, and what is still owed.** The UI guide's phone shell was a bar of two keys, Search and New, with a
tab bar named as rejected, and a new bar "goes to Sayo first" (section 5, R12). Dev2 approved the mock, and Sayo said
yes to the bar at 3:29 PM ET on 2026-12-24: Notes, Mail and You with a round New button beside them, on those three
lists only. Dev2 then approved four (9:14 PM ET). Section 5 says so, and that it has no flag.

**What a simplification would cost.**

- *Drawing glass on Android* costs frames there, so its bar is the same paper, solid (`Glass.tsx`).
- *The bar on every screen* takes 76 points from the foot of a note for a control nobody uses while reading.
- *Moving the drawers through React state* drops frames on a long note, which is the one thing the swipe is for.
- *A separate phone app* instead of slots in the console's frame means two note pages, two chats and two Settings to
  keep the same.

**The apps.** They were held back at first until their half of the swipes had been tried on a device. Dev2 asked for them
the same evening (6:17 PM ET), so they went out over the air with that half run in a
browser and not yet on a phone; putting them back is one line (`on` in `usePhoneShellState.ts`) and one more update over
the air. Four things only the app has:

- *The track is as wide as the page and both drawers* (`DragTrack.tsx`). Android gives a view no touch that lands
  outside its bounds, so a drawer hung off the page's edge would draw and not scroll.
- *The editor says when a drag is its own.* It is in a web view, which the swipe cannot see into: `sidewaysTouch.ts`
  tells the app when the finger is on a wide table or a selection, and the page keeps still (`swipeHold.ts`).
- *Android's Back closes what is open* over the page: a drawer, Tex, You, a pick of notes, or a chat (`useHardwareBack.ts`).
- *Hiding Android's keys lets go of the note* (`LiveEditor.tsx`). Back leaves the caret where it was, and a note being
  written keeps every sideways swipe.

**Not yet:** Find in note, Outline and opening a comment from its highlighted words are in the browser only, for the
same web view. Project pages and the org chart came on 2026-12-27.

**Held by:** `__tests__/phoneShell/` (the swipe's rules, the lists, the menus, where the shell is drawn and that it draws
nothing anywhere else, in `browserHalves.test.ts` the three things the browser's halves got wrong once, and in `findPlace.test.ts`
where the find bar is drawn and what closing it leaves).
