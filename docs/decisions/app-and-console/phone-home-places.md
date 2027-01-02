# Pins and "You open most" live on the account, and follow a move for whoever may see it (2026-09-30, revised 2026-10-13)

The phone's new Home (Apple Notes style, approved by the owner on
2026-09-30) shows **Pinned** tiles and a **You open most** rail. The owner
decided both belong to the signed-in person, not the device, so they are the
same on every phone and browser.

- **Where they live.** Two Convex tables, `placePins` and `placeOpens`
  (`apps/convex/functions/lib/schema/places.ts`), read and written only
  through `functions/places.ts`. They hold paths and counts, never note text:
  the same kind of metadata share rows already hold. Nothing takes a user id;
  every function reads and writes the caller's own rows, and a workspace the
  caller is not in is refused like one that does not exist.
- **Bounded.** 60 pins and 300 open rows per person per workspace; opens are
  counted per UTC day and forgotten after 14 days. The stalest open row makes
  room at the ceiling; a pin past it is refused.
- **Swept** with the member when they leave or are removed, with the account,
  and with the workspace.
- **A path is a pointer, not a grant.** The phone intersects every place with
  the tree the person can see now, so a note that moved out of reach, or was
  made private, simply stops showing.

## Places follow a move for whoever may see where it went (revised 2026-10-13)

Until 2026-10-13 only the **mover's** places followed a move made in the app,
because a Convex query could not ask the bucket who may see a path, and
rewriting another member's pin could hand them a path `privacy.md` keeps from
them. The Convex tree now mirrors the rules, so every member's places follow
a move (made in the app, by an agent, or queued) where that
member may see each place's new name, judged one place at a time; anybody
else's stay put and stop showing, and an undo brings them back. See phase 4
B2 in [convex-tree](./convex-tree.md).

Reversing the per-place check means a pin that leaks a private folder's name
to a team member: `places.test.ts` ("a member who may not see where it went
keeps the old path") and `nodes/treeNamesAndPlaces.test.ts` fail.

## The phone's Home, and a bottom bar that is Apple Notes' (2026-09-30)

The owner approved the Apple Notes style Home and asked for "the exact Apple
Notes nav bar" on every phone screen. So:

- **Home is the workspace's own page on a phone** (`home/PhoneHome.tsx`), in
  place of the root folder listing: tag chips, Pinned, You open most, the
  three most recent notes, All folders with what each holds (notes and
  folders counted all the way down), and then the Notes that sit outside
  every folder. That last section is not optional: Home replaced the only
  listing of the root, so without it a root note (`todo.md`, or a website's
  Pricing page for a visitor) had no way in. A pointer layout keeps the
  listing, because its tree is on the screen beside it.
- **The bottom bar is a search field with a microphone, and a round
  new-note button** (`ConsoleBottomBar`). The five keys it replaced each
  have a home: Back is the path bar's and the system's; Browse and Recent are
  what Home lists. The microphone opens search, where the keyboard's own
  microphone key dictates.
- **A new note is one press**, in the folder on screen, and from Home in the
  Inbox (`0-inbox`, created by the note if the workspace has none). **Held**,
  the button raises the sheet with everything else a `+` starts — a drawing,
  a folder, a chat, a meeting — so none of those lost their route on a phone.

Reversing it means a bar of keys that duplicates Home, or a create sheet in
front of every note. `phoneHome.test.ts`, `bottomRowWidth.test.ts` and
`consoleChrome/phoneDestinations.test.ts` fail.

## A folder's page, and "Search in <folder>" (2026-09-30)

Boards 07, 07b and 08 of the same artboards.

- **Under a folder's title on a phone** (`home/PhoneFolderHead.tsx`): what
  it holds, counted all the way down; the faces of whoever changed something
  in it this week (an agent is a robot); the latest change in one line, which
  opens that note; and two buttons, New folder inside and ••• for the
  folder's own menu. It replaces the pointer layout's visibility sentence,
  which the people mark beside a shared folder's name already carries.
- **Pin to Home** is a row in a single file or folder's menu, at every
  density, and it writes the account's pins above.
- **The bottom bar reads "Search in Clients" on a folder's page**, and the
  search it opens asks the gateway with `prefix: "clients/"` — the trailing
  slash so a sibling named `clients-old` never matches. The device's copy and
  the loaded names are narrowed by the same test. One chip, Everywhere,
  widens it; closing search forgets the folder, so ⌘K or Home's field always
  searches the whole workspace.

Reversing the reset means a search from Home that silently skips most of the
workspace. `consoleChrome/phoneSearchScope.test.ts` fails.

## Recent is yours (2026-10-05)

The owner, on a phone: *"the recent page doesnt actually show the notes that
I've personally recently opened/edited"*. Recent was the three notes changed
last, by anybody, so in a busy shared workspace a teammate's or an agent's
edits pushed out the note you had just been in.

- **Recent is a fourth kind of place**, `placeRecents`: a path and a time per
  note, on the account, private to the person, at most 50 per workspace (the
  oldest goes). The same rules as pins and opens: paths never text, rows follow a move
  for whoever may see where it went, the tree decides what is drawn.
- **Opening a note counts, and so does typing in it**, at most once a minute
  (`useRecordRecent`), on every layout, so a note written on a laptop is in
  Recent on the phone. Another person, or an agent, changing a note never
  moves it in your Recent.
- **An account with no rows has an empty Recent**, not the old list: showing
  somebody else's edits under "Recent" is the bug. Only the homepage's
  visitor, who has no account, still gets the notes changed last.

Reversing it brings back the bug. `phoneHome.test.ts`,
`recordRecent.test.ts` and `apps/convex/__tests__/placeRecents.test.ts` fail.

## The note's top bar: ‹ opens the levels, ••• holds reading (2026-10-13)

The owner, on an iPhone: the eye "doesn't seem too important", there should be
a Home button somewhere, and "‹ health" — the back capsule spelling out the
folder — "looks ugly". Of the boards (`/note-top-bar/` in the project files),
they picked pressing back and having a menu open.

So the top-left below Home is a round ‹, the same key as ••• on the right. On a
page with folders above it, pressing it opens the levels: **Home first**, then
each folder down to the page's own (`phoneBackLevels`). That first row is the
bar's Home button; there is no second one. A page at the top of the workspace
has only Home above it, and ‹ goes there at once, because a one-row menu is a
press that asks for another press. Reading mode is the first row of the •••
sheet (`noteActionItems`' `read`), offered to anybody who can open the note,
and never on the note's bottom bar.

Reversing either brings back what was asked away: the folder's name in the
corner, or an eye on the bar. `noteChrome/pathBar.test.ts` presses ‹ and a
level; `noteChrome/topRowGroup.test.ts` asserts no eye and reading first in •••.

## Home is drawn once, as the person's own list (2027-01-02)

Switching workspace on a phone redrew Home several times in under two seconds:
the last workspace's notes, the top folder's, everyone's newest 50, then the
person's own. Pins and recents that had not arrived looked the same as having
none, and having none is what draws the newest.

So Home knows the difference. `useHomePlaces` and `useHomeSource` say whether
they are `settled`, and until both are, the page under the title stays quiet,
with grey rows after a second and the best list there is after 2.5 seconds, so
a phone with no answer is never stranded, and it waits once for each workspace
opened, not again on the way back from a note (`useHomeOnce`). Somebody with no
edit of theirs in Recent waits for the activity feed too, which is the other
place that says what they wrote. The phone keeps the pins and recents
it was last given for each workspace (`keptPlaces.ts`: names and times, in the
offline copy, at the clearance that read them, cleared with it), so there is
usually nothing to wait for. Profile goes away with the page it was over.

Reversing it brings the flicker back. `phone/homeSwitch.test.ts` and
`phoneShell/profileGoesAway.test.ts` fail.
