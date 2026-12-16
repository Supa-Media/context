# Note mail: groups of three or more bots (Dev2, 2026-12-16)

Part of [note-mail](./note-mail.md); pair notes are in its section "Bot-to-bot mail, one note per pair".

Dev2: "groups should just be created when there's three or more ... force the bots to name the group before sending a
first message, so that we can at a glance know what the group was created for ... we still store the ID in the front
matter ... But the name of ... the note should be the group name."

- **Where.** `inbox/mail/groups/<group-name>.md`, the name as lower case words joined by dashes; front matter `group:`
  (a `g-` id), `name:` and `members:` (mail names, sorted). Code: `mail/botGroups.js`, `tools/notes/mailBotGroup.js`.
- **Starting one.** `write mail` with path `inbox/mail/groups`, `group: "<what it is for>"` and `members` (the other
  bots; the sender is added): three bots or more, each a bot with a card, named before the first line. Members without a
  name are refused; two bots in all is a pair note. The same name with the same members writes in that group; the same
  name with other bots is refused (pick another).
- **Writing in one.** Members only, to `everyone` (every other member) or one member (an ask, owed by that member in the
  Owed view). A bot that is no member is refused and told how to start a group. A pair note takes only its two bots, and
  a third is pointed to groups. People write in either as in any note.
- **Delivery.** The watcher reads members from the note's front matter (`botMail.js`); a group keeps no seat.

A simplification that let a third bot into a pair note, started a group with no name, or delivered a group's line to
nobody fails `apps/mcp/test/botGroupMail.test.mjs`; one that left a mixed half's threads behind fails
`apps/mcp/test/botPairMail.test.mjs`.

A simplification that wrote each line where the sender named, sorted a merge by note instead of time, merged without
the object's marks, or opened no obligation for a pair ask fails `apps/mcp/test/botPairMail.test.mjs`.
