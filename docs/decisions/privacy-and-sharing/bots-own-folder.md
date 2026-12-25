# Privacy and sharing — A bot reads its own private folder

_See `docs/decisions/README.md` for the index._

### A bot reads its own private folder in its person's personal workspace (decided by the owner, 2026-12-25)

A run Context starts for a bot reads at the `team` tier, and new notes in a personal workspace start private. So a
bot made there could not read its own card, and never ran until its person shared the folder with the workspace. Asked
"Let a bot read its own private folder in a person's own workspace?", the owner said yes.

**The rule.** A bot's own run, and its helper's, opens what is private under `bots/<person>/<bot>/`, and nothing else
private. The tier stays `team`. The session holds one more name, `@#own-folder:<that folder>`, and `canSee` opens a
`private` path only inside it (`apps/mcp/src/privacy/engine.js` `ownFolderName`). `session.js` `ownFolderNames` gives
the name only when all of these hold:

- the grant is a bot run's or its helper's, by the client id the control plane wrote when it minted it;
- the workspace is the one the grant was minted for, so a bot of the same name in another workspace opens nothing;
- it is a personal workspace and the bot's person owns it. A shared workspace is unchanged;
- `<person>` is that workspace's handle (or an earlier one) and `<bot>` is the bot's mail name, exactly;
- `bots.own-folder` is on for the person.

A folder inside it kept for a group stays closed, and a seal outranks it. The name can't come from the control plane:
its colon is refused in every granted name.

**It reads, and changes nothing there.** A save, a delete or a copy into what is private there is refused by the
store itself (`store/privacyAuthority.js` `viewOnly`), so no tool can miss it. A move or an archive is judged without
the name (`rulesForMoves`, `withoutOwnFolder`) and says "not found" as before: landing in a team folder would publish
the note. So such a bot can't yet answer a mail kept in its private folder or save its memory there.

**The name is held at the agents' door alone** (`/mcp`, Tex's) and at the start of a run (`session.js`
`sessionFromPayload`, `ownFolder`). The app's routes and sockets take any grant, a run's included, so a session there
never holds it, and the workspace object judges a trash, a restore or a move without it whoever asks.

**The card must be the one in the folder.** An editor in the person's workspace could write a second card under the
same mail name and have the bot read its private folder on their instructions. `openForBot` starts no run from a card
elsewhere while the folder has one of its own.

**What this does not stop.** Anyone who may write to the bot can ask it what it knows, and it can now know what is in
its own private folder. That is the bot's judgement, as it is for everything else it reads. Keep what the bot must not
repeat out of its folder.

`apps/mcp/test/botOwnFolder.test.mjs` and `botOwnFolderRoutes.test.mjs` fail if any of these is dropped.
