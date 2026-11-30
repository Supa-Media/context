# Bots are grouped by whose they are: `bots/<owner>/<bot>/`, and a mail name on the card

*Decided by the owner, 2026-11-28* (thread "Group bots by owner", the plan
"Bots grouped by owner").

**Why.** Two people may each want a bot of the same name. Shyoh set up a Muse
for AEO and SEO while Seyi's Muse already held Operations and the Scorecard;
with one flat `bots/<bot>/` folder per name, the second Muse had nowhere to
go, and "Muse" in an owner line, a webhook or a check-in could only mean one
of them.

**What it is.** (`packages/shared/src/botFolders.cjs`, read by the gateway,
the workspace object and the app alike.)

- **A bot's folder is `bots/<owner>/<bot>/`** (`bots/seyi/muse/`,
  `bots/shyoh/muse/`). A name is unique only inside one owner's folder; a
  second Muse for the same person is refused with "call it Muse 2 or rename
  it". The older `bots/<bot>/` folders (and the Areas folder's `bots/` and
  `people/` before them) are still read, so nothing breaks before a
  workspace's folders move.
- **A bot's mail name is on its card as `mail_name:`**: what its mail lines
  are signed with, and what its webhook, its login binding, its check-ins and
  its inbox are kept under. A card without one keeps its folder's name, which
  is the mail name every existing bot already has (`muse`, `beth`), so no mail
  line, webhook or binding changes when its folder moves. A new bot whose name
  another owner's bot already signs with gets `<bot>-<owner>` (Shyoh's Muse:
  `muse-shyoh`), so mail names stay unique across the workspace.
- **A name is looked up for whoever says it.** `setup_bot`, `bind_bot`,
  `manage area`'s `owner`/`delegate`/`bot`/`webhook`, orient's roster and the
  mail tools try the speaker's own folder first: when Shyoh says "Muse" it is
  `bots/shyoh/...`. Only if the speaker has none does it fall back to the one
  bot of that name elsewhere; a name two other owners share is refused with
  both listed. A mail name (a mail line's sender, a bound login's bot) names
  its one bot whoever reads it.
- **An area's owner line says whose bot it is when the name is shared**:
  `owner: Muse (@shyoh)`, written so by `manage area` and the panel. Plain
  `owner: Muse` keeps working while only one Muse exists; where two do, it
  reaches the one whose mail name is the name's own (`muse`), as before.
- **The app says "Shyoh's Muse" only where two bots share a name**; elsewhere
  just "Muse" (`botShownName`).

**What a simplification would cost.** Keying anything by a bot's words
instead of its mail name (as check-ins were until this change) lets Shyoh's
Muse check in, answer or be woken as Seyi's. Dropping `mail_name:` and
deriving the mail name from the folder again renames every bot whose folder
moves, which breaks its webhook and binding. Dropping the speaker-first rule
makes every shared name ambiguous for its own owner.

**Tests.** `apps/mcp/test/botFolders.test.mjs` (lookup, mail names, labels),
`apps/mcp/test/setArea.test.mjs` (a second Muse, a shared name refused, a
webhook kept under the speaker's bot, the roster),
`apps/mcp/test/botMail.test.mjs` (mail and helpers reach `muse-shyoh`), and
`apps/mcp/test/botInbox.test.mjs` (a check-in is the bound mail name's).

## Every folder directly in `bots/` is a person's (2026-11-29)

Dev, 2026-11-29: "prevent this from happening in the future", after Shyoh's
Cursor bot beth-v2 wrote its mail to Grok Bot as `bots/grok-bot/mail/beth-v2.md`
(orient still described `bots/<bot>/`), so a folder named after a bot appeared
beside `bots/seyi/` and `bots/shyoh/` and Grok Bot never read the mail.

- **A write, a mail line or a move that would start a new folder directly in
  `bots/` is refused unless the folder is somebody's** (`tools/notes/botsRoot.js`):
  already there, the writer's own handle, an owner a bot card names, or a card
  for that owner's bot (`bots/<owner>/<bot>/about.md` saying `belongs_to`).
  The older flat card of a bot that names nobody is still made, unless a bot
  here already answers to that name.
- **A folder named after a bot is answered with that bot's own folder** and
  the path to use instead (`bots/seyi/grok-bot/mail/beth-v2.md`); any other
  name with the layout. Only notes and cards the caller can see are read.
- **Orient describes `bots/<owner>/<bot>/`**, so agents are told the right
  shape before they write.

**What a simplification would cost.** Dropping the check lets every agent that
guesses `bots/<bot>/` start a folder nobody reads, so its mail is lost.

**Tests.** `apps/mcp/test/botsRoot.test.mjs`.
