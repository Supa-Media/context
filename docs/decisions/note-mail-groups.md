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
  Owed view). Tex is no member, but a line may name `tex` once it has joined the note's mail, as in any note. A bot that
  is no member is refused and told how to start a group. A pair note takes only its two bots, and a third is pointed to
  groups. People write in either as in any note.
- **Delivery.** The watcher reads members from the note's front matter (`botMail.js`); a group keeps no seat.

A simplification that let a third bot into a pair note, started a group with no name, delivered a group's line to
nobody, or refused a line to a joined `tex` in a group note fails `apps/mcp/test/botGroupMail.test.mjs`; one that left a
mixed half's threads behind fails `apps/mcp/test/botPairMail.test.mjs`.

A simplification that wrote each line where the sender named, sorted a merge by note instead of time, merged without
the object's marks, or opened no obligation for a pair ask fails `apps/mcp/test/botPairMail.test.mjs`.

## People in a group, started from Agent Mail (Seyi, 2026-12-24)

Seyi: "easily create groups", and, asked who can read a group a person starts, "Open to the whole team".

- **Members.** Bots by mail name and people by `@handle`, 3 to 12 at the start. The workspace object settles each name
  (`mailRows/who.js`): a handle that is no member of this workspace, an app, a bot without a card and an empty position
  are refused, whoever asks. So that an editor can pick a colleague the object has not met, the control plane's
  `resolveHandles` answers an editor too, for this workspace's own members only; an owner's answer is unchanged.
- **Who can read one.** The team, as for a person's direct mail to a bot. Members say whose Inbox it sits in and who a
  line reaches, never who may read it: that is the note's own access. No link is made, and a guest finds nothing of it.
  The New group and Add someone screens say so in one line. Someone added later sees the earlier mail: it is one note.
- **Starting one.** From New message, or with the same `write mail` a bot uses. A person may leave the name out, and it
  is called by the others in it; a bot still names its group first. Pressed again after a lost answer, it is the same
  group. A group bots start among themselves keeps the access its members' cards give it, and stays out of the Inbox.
- **Changing one.** Whoever is in it adds, takes out or renames: `write mail` on its note with `group`, `add` or
  `remove` and no text. Two stay at least. The note keeps its path, so its chat, links and threads stay.
- **One name, one group.** A new group or a new name is checked against what groups are called now, not against their
  notes' names, which a rename leaves behind. The same name and people is that group. A group the asker can't open is
  not told to them, so theirs may share its name.
- **Bots that check in hear it.** What a person says to everyone in a group waits in each member bot's check until the
  bot reads the note or writes in the thread. It is nobody's to answer: never counted, timed, escalated or handed to
  a bot outside the group (`botInbox.js` `TO_GROUP`). What a bot says to everyone stays a note, as anywhere else.
- **A line for one person** goes to everyone with their handle in front. A mail line's `to` can't hold an `@handle`:
  readers older than this would drop the line.

A simplification that let a stranger in, left a group out of its members' Inbox, or let someone outside it change it
fails `apps/mcp/test/mailGroupPeople.test.mjs`; one that told an editor of accounts outside the workspace fails
`apps/convex/__tests__/nodes/setAccess.test.ts`.
