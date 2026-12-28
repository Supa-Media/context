# Privacy and sharing — A bot uses its own private folder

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
- `<person>` is that workspace's handle (or an earlier one) and `<bot>` is the bot's mail name, exactly.

A folder inside it kept for a group stays closed, and a seal outranks it. The name can't come from the control plane:
its colon is refused in every granted name.

**It writes there too, and what it writes stays private.** Asked "Can a bot write in its own private folder, not just
read it?", the owner said yes (2026-12-25). A run answers mail and keeps its memory and transcripts there, which reading
alone left it unable to do.

- **It publishes nothing.** A save asking for `team` or a link is refused, visibility was always the owner's to change,
  and a move or an archive is judged without the name (`rulesForMoves`, `withoutOwnFolder`), so it says "not found":
  landing in a team folder would publish the note.
- **It removes nothing.** A delete, or a copy over a note, is refused by the store itself (`store/privacyAuthority.js`
  `keptAt`), so no tool can miss it. Purging a note's editing history, or taking a phrase out of it, is refused at the
  engine's own entries (`packages/collaboration/src/index.js` `removingEntry`) as well as in the tool that redacts. So
  its person can bring back from its history any `.md` note a run overwrites. A `.csv` or `.html` file has no such
  history, here as anywhere.
- **It may edit its own card,** the limits on it included, as a bot whose folder is shared with the workspace already can.

**The card that starts the run decides, once.** A grant names its bot by mail name alone, and an editor in the person's
workspace could write a second card under that name. So `openForBot` asks `botRunner/ownFolder.js` as the run starts:

- the card is the folder's own `about.md` (compared without case, as every rule is) and is private: the run holds the
  folder, and the workspace's object records that by the hash of the run's own token until
  it expires (`workspaceStore/runFolders.js`). Never by the grant's id: a later run can be given the same one. Where that can't be recorded, the run waits;
- the folder has a private card and the run was started from another: it doesn't start;
- anything else, a card shared with the workspace included: the run reads as any other does. Other people can write what
  that card tells it to do.

**The name is held at the agents' door alone** (`/mcp`, Tex's), and there only for the folder recorded for that token
(`http/agentSession.js`); no row, or one that can't be read, is no folder. The app's routes and sockets take any grant, a
run's included, so a session there never holds it, and the workspace object judges a trash, a restore or a move without
it whoever asks.

**Its transcript leaves out what its tools answered.** A transcript is read by everyone its folder is shared with. For a
bot any of whose runs held the folder within the last day, wherever its card is by then, it keeps the bot's own words
and which tools ran or failed, and no result, diagnostics or helper's error output (`mayHaveReadOwnFolder`). A private
note the bot quotes in its own words is still in the transcript, for everyone its folder is shared with.

**What this does not stop.** Anyone who may write to the bot can ask it what it knows, and it can now know what is in
its own private folder. That is the bot's judgement, as it is for everything else it reads. Keep what the bot must not
repeat out of its folder.

It had a feature flag until a real private bot had read its card and saved a note in production (2026-12-26). The flag
is gone: it is on for everyone.

`apps/mcp/test/botOwnFolder.test.mjs` and `botOwnFolderRoutes.test.mjs` fail if any of these is dropped.
