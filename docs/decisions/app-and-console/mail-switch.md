# A workspace turns Mail off

SUPA-541, 2027-01-02. Seyi: *"off should never remove the underlying files, but it
should remove the UI and stop the functionality of the app."* Mail has a switch in
Settings > Apps. It is on until somebody turns it off, and on where the switches
can't be read.

**Off, Mail has no screens and is quiet, and every message is still kept.**

- **The page goes**, with its button on the rail, its tab on the phone and the dot
  for something new. An old link to it opens the workspace instead
  (`plugins/mailOn.ts`). Everything that opens Mail from another page asks for its
  route, and there is none.
- **No phone is alerted to mail** (`workspaceStore/phoneAlertWatch.js`). A message
  that came while it was off is not told later either, unless Tex hands it to its
  person once Mail is on, which is news of its own. Comments still alert, since
  they are the note's.
- **Messages still arrive.** Mail is how people, positions and bots reach each
  other, so sending and keeping one is Context's and has no switch. Bots answer
  theirs, asks keep their times, and mail written offline is still sent.
- **The notes stay** where they are, as ordinary files.

On a phone Tex's own chat is a tile in Mail. With Mail off, Tex is still beside an
open note, one swipe left. Bots has a switch of its own
([bots-switch](./bots-switch.md)).

Tests: `apps/mcp/test/phoneAlerts.test.mjs`,
`apps/mobile/__tests__/apps/mail/mailOff.test.ts`.
