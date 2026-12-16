# Note mail: areas take no mail (Dev2, 2026-12-16)

Dev2: "people shouldnt be mailing to an area anymore, just to project mail, direct mail or a group". Mail used to be one
note per sender in an area's folder (`<area>/mail/<sender>.md`), so a conversation's place depended on which area the
sender picked, the area could not move without its mail, and the same two bots talked in several notes. Now mail goes
only to a position or a bot (`inbox/mail/direct`), a project (`project:<id>`, its `mail.md`) or a group
(`inbox/mail/groups`).

- **"Area" is a shape** (`apps/mcp/src/mail/areaMail.js`): any `<folder>/mail/<name>.md` outside a bot's folder, a
  project's, `inbox/` and `archive/`. No folder name is special, so a workspace that keeps its areas somewhere else is
  covered the same way.
- **A send there** (`tools/notes/mailArea.js`): a reply in a thread the note still holds stays there until it moves; a
  reply in a thread that moved follows it to the note the pointer names; a new line `to: "role:<position>"` or `to` a bot
  goes to `inbox/mail/direct` (position conversation, or the pair note, for a bound bot); a routine's answer
  (`standing: true`) goes in its routine's own note, found by its topic; a person's line to a bot is told the bot's own
  folder; anything else is refused with the ways to write instead. A memo (`read_only: true`) is an area's
  announcement, not mail to it, and is untouched. `manage area` no longer makes a mail note for a bot it seats, and a
  routine's answer is asked for in its own note everywhere a bot is told (`areaRoutines.cjs`, `botHooks.cjs`
  `answer_in`, the run brief, the templates).
- **Moving what exists**: `manage mail_archive { areas: true }` (owner, dry run first, a share of notes per call) keeps
  each area mail note's whole text in `archive/mail-<yyyy>-<mm>/<same path>` (merged with an earlier archive copy, every
  line once), sends each open thread where it would be written today (two bots to their pair note, three or more to a
  group named after its topic; a seat's name counts as its holder, and the area's holder is the other side of a thread
  with one bot), has the object move what it keeps about those threads (`ws.mail.adopt` with `threads`), reads each
  target back, and only then leaves the area note as a pointer. A thread with no second bot (a person's) stays in the
  pointer, answerable there.

A simplification that let a new line land in an area's mail again fails `apps/mcp/test/areaMail.test.mjs`.
