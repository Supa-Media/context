# The phone as three tabs and two drawers

## Three tabs, a New key, and drawers either side of a note (2026-12-24, on trial behind a flag)

Dev2 asked for the phone to be rebuilt from the ground up as a cross of Obsidian's phone app and Claude's: a bar at the
bottom that moves between notes, mail and the account, the file tree a swipe away, and what is useful about a note a
swipe the other way. A playable mock of every screen was approved on 2026-12-24 ("simple always wins unless complexity
is actually needed"). This is that mock, built.

**What it is.** With the flag `app.phone-shell` on (staff first), a phone's browser draws:

- **A floating bar** of Notes, Mail and You, with one round New key beside it. It is on the three lists only. An open
  note, a chat and Settings have nothing at their foot.
- **Notes**: pinned notes, then what you wrote, by day. Names and times only.
- **The files, a swipe right** of Notes and of an open note: search, the whole tree, and the workspace at the foot.
- **Tex and Comments, a swipe left** of an open note, with a key for them at the top right beside •••.
- **Mail**: what waits on you first, then the chats. A chat is a page pushed over the list; a swipe right goes back.
- **You**: the workspaces, Shared with me, Settings and Help. Settings is a page pushed over it, with the same swipe back.
- **Search** is a full screen with its field at the top, and its last row makes a note called what was typed.

With the flag off, the phone is exactly what it was: `PhoneShell` returns its children.

**How it is built.** `features/console/phoneShell/` goes around the console's own frame and swaps three of its slots (the
top left, the top right and the bottom bar). Every page is still drawn by what drew it before, so a note, a chat and
Settings are not forked. The swipe's rules are numbers in `drag.ts`, shared by the browser (touch events writing
transforms straight onto the elements, never through a render) and the app (the gesture thread). A swipe never starts
while somebody is typing, on a selection, or on something that scrolls sideways itself.

**What it overturns, and what is still owed.** The UI guide's phone shell was a bar of two keys, Search and New, with a
tab bar named as rejected, and a new bar "goes to Sayo first" (section 5, R12). Dev2 approved the mock, and Sayo said
yes to the bar at 3:29 PM ET on 2026-12-24: Notes, Mail and You with a round New button beside them, on those three
lists only. Section 5 now says so. What is still open is the separate decision to turn it on for everyone. Until then
the flag stays staff only, and everybody else's phone keeps the two-key bar.

**What a simplification would cost.**

- *The bar on every screen* takes 76 points from the foot of a note for a control nobody uses while reading.
- *Moving the drawers through React state* drops frames on a long note, which is the one thing the swipe is for.
- *A separate phone app* instead of slots in the console's frame means two note pages, two chats and two Settings to
  keep the same.

**Not yet:** the shell is drawn in a phone's browser only. The iPhone and Android apps keep today's screens until their
half of the swipes has been tried on a device (`HERE` in `usePhoneShellState.ts`). The app's editor is in a web view, so Find in note, Outline and opening a comment from its
highlighted words are in the browser only. Project pages and the org chart are drawn in the mock and not built.

**Held by:** `__tests__/phoneShell/` (the swipe's rules, the lists, the menu, and that the shell draws nothing with the
flag off).
