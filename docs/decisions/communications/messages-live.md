### Messages are read on the person's Mac when asked, while it is online, and nothing is copied (owner, 2026-12-24)

_Part of [Communications](../communications.md)._

_The gateway's half came first. The Mac's half, under `apps/desktop-tauri`, comes with the Rust app; until it does, no Mac connects and nothing here changes an answer._

The owner decided it on 2026-12-24, while the desktop app was being rebuilt in
Rust: "We actually don't need to back up the entire iMessage history then. We
just need to be able to read and send messages when the computer is available
online." This covers reading. It brings iMessage back under
[live-not-copied](./live-not-copied.md): the source is the Mac, and it can be
asked when it is awake.

**What this does not change.** The Electron app goes on backing up as
[messages-backup](./messages-backup.md) says, its routes stay, and nothing
already backed up is touched. The import of texts into notes stays retired
(owner, 2026-10-21).

**How a laptop is asked.** Nothing can reach a laptop, so it dials out. The Mac
app holds one WebSocket to the person's own workspace object
(`GET /messages/mac/socket`, `apps/mcp/src/workspaceStore/macSockets.js`;
`apps/desktop-tauri/crates/mac-link`). `askMac` asks one op over it and waits.
The object hibernates between asks, and the platform answers the pings, so an
idle Mac costs next to nothing.

- **Who may connect:** the owner of a personal workspace, on a grant that can
  write and has private access, with the token in the header. The same rule
  as posting a backup. A socket lasts 15 minutes and is opened again under a
  fresh check; revoking the grant closes it at once.
  Nothing ties the route to the desktop app: any app the person gave write and
  private access can connect and pose as their Mac. It cannot make the real Mac
  read or send, but it can answer a search with made-up texts, and once sending
  exists it can receive a text meant to be sent and claim that it was. That is the
  trust the backup route already gives such an app.
- **Who may ask:** whoever could read the backup, by the same check
  (`textsCleared`): the owner on a private connection, never a group chat,
  never another workspace. Everyone else gets the answer they would get with no
  Mac there, so nobody learns that somebody's Mac is online.
- **What may be asked** is a name written in the gateway's code. No argument or
  note can name an op, and the Mac runs only the ops it registered.
- **An ask is delivered once and never retried**, by either side, because the
  same line will carry sending. The Mac is knocked on first and has 5 seconds to
  answer, so "offline" always means it was never asked. "Timeout" means nobody
  knows.
- **Nothing asked or answered is stored or logged.** A log line has the op, a
  result code and the time taken. The one row the object keeps is when a Mac
  was last there, which tells "offline" from "never connected".

**What the Mac answers.** `texts.search`, `texts.list` and `texts.read`
(`apps/desktop-tauri/crates/messages`), at most 50 texts each, in the backup's
record shapes. It opens `chat.db` and Contacts read-only and in place, never
opens an attachment, and never says what a sender took back. A search stops
after 8 seconds and says how far back it got.

**The person's switch** is the one that turned the backup off, so a person who
said no before has still said no. It is read again for every ask. macOS also
has to be given Full Disk Access. A Mac app reports which Mac, whose texts and
what is in the way as `live`, in place of `backup`
(`packages/desktop-bridge/src/messagesBackup.ts`). Settings › Messages does not
read `live` yet: that change needs an approved mock first, and until it lands
the page asks for an update and offers no switch.

**When the Mac cannot answer**, the tools say why. If there is a backup, they
answer from it and say that it is an older copy. A person who has only ever had
the backup sees no difference.

**What it costs.** With the Mac asleep, off or away there is no answer, or an
older one. Turning this back into a copy would answer more often, and would
put every text a person has in their storage again, which is what the owner
decided against.

**What fails if it is undone:** `apps/mcp/test/macLink.test.mjs` (who may
connect, revoking, once only, offline and timeout apart),
`apps/mcp/test/textsLive.test.mjs` (who may ask, one workspace's Mac and no
other, nothing kept), and the tests of `context-mac-link`, `context-messages`
and `context-messages-service` under `apps/desktop-tauri`.
