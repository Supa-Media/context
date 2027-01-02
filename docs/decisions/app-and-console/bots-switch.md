# A workspace turns Bots off

SUPA-541, 2027-01-02. Seyi: *"off should never remove the underlying files, but it
should remove the UI and stop the functionality of the app."* Bots has a switch
in Settings > Apps, as Areas, Organization, Projects and Meetings do. It is on
until somebody turns it off, and on where the switches can't be read.

**Off, every bot is paused, whatever its card says.** `paused: "true"` on a card
already stops a bot everywhere, so the switch reads each card as if it said that
and leaves the note alone. Two places do it: the workspace's object, where it
lists the cards (`workspaceStore/botDirectory.js`), and the gateway, where it
reads one (`botRunner/botsOff.js` `unlessOff`).

- **Nobody is called.** The object's calls to a bot go through one check
  (`workspaceStore/botsSwitch.js` `telling`): mail, routines, asks and wakes.
- **A run going now is stopped**, in its box or on its computer. Tex takes no word
  to stop a turn, so the grants its run holds end instead: it can read and
  write nothing more here.
- **Routines stop**, every app's, since a bot carries out each one. One that fell
  due meanwhile is not sent late.
- **Mail and asks wait.** A message to a bot is saved in its note and stays in the
  bot's queue. Time off never makes an ask late: on again, each one has its whole
  time to be seen, and its bot is called.
- **A bot that checks in by itself** is told Bots is off and that its mail waits. Its
  own connection still works, because only its person may revoke one.
- **Its doors say so.** The bot page's calls and `bot_run` answer `on: false, off:
  true`. Taking something back from a bot (its logins, a sign-in, a secret) still
  works: turning an app off never removes a protection.
- **The page goes.** The bots folder and each bot's folder are ordinary files
  (`plugins/botsOn.ts`).

What stays Context's stays: mail itself, comments, approvals and who may act for
whom. Tex's own chat is another app.

Nothing is deleted or rewritten, so turning Bots on again needs no repair.
Tests: `apps/mcp/test/botsSwitch.test.mjs`,
`apps/mobile/__tests__/apps/bots/botsOff.test.ts`.
