# A workspace on a Mac is reached through that Mac, by its owner alone

SUPA-544, 2026-12-31. A workspace can be kept on its owner's Mac instead of in Context's cloud. Until now nothing but
that Mac could open it: the owner's phone, browser and AI apps were all told it had "no reachable storage" and that its
owner could "reconnect it from their dashboard", which was never true.

## What happens now

- **The Mac dials out, once per workspace it keeps**, with its own sign-in, and holds one socket to that workspace's
  object. The object is only the meeting place. It has no rows, no members and no notes for such a workspace.
- **The owner's other devices** post the app's own small commands to `/device-workspace/own`; the gateway hands each to
  the Mac and passes the answer back. In the app this is another door of the same type the Mac app has (`LocalNotes`),
  so one file browser serves both.
- **Connected AI apps** name the workspace (`context: "@name"`) and get `orient`, `search`, `fetch`, `write` and
  `manage` move and archive, in the usual shapes (`tools/localWorkspace.js`). Everything else says it isn't available
  there. Nothing is quietly skipped.

## Who is let in

The gateway's session decides, on every request, because the object has no member list to decide from: the row says
`hosting: "local"`, the caller's role is `owner`, and the connection holds `context:private`, since the Mac serves every
note it keeps. A group chat, a bot's helper, a seat run and a job on a computer are refused whatever their scopes.

- **The socket answers the account that dialled it and nobody else.** Another owner of the same workspace finds no Mac.
- **Only the desktop app's own client may dial**, and its grant is asked about again before every command, so
  disconnecting the Mac in settings stops the next one.
- **Members are told where it is and no more**: one sentence, the same whether the Mac is on or off, and never its name.
  A stranger gets the refusal an invented name gets.
- **Sharing is unchanged.** What a Mac's owner shares goes over the older per-reader sockets, which skip this one.

## What may be asked

`list`, `find`, `read`, `history`, `query`, `create`, `save` and `move`, checked before the Mac hears of them. There is
no `delete` and no `reindex`: the app's Delete is a move to `trash`. A command is at most 1 MB.
A picture or another file crosses in pieces of 512 KB (`file_read`, `file_piece`, `file_keep`), so a big one is many small
commands; keeping one needs write access, and the Mac checks its hash.

A note's version is `<row id>-<version>`. A write opens the note by the id in its version, so it can't land on another
note that has taken the path since. A whole save over an existing note needs that version.

## When the Mac isn't there

- **Asleep is one code and one sentence**: `mac_asleep` (503) with the Mac's name, `MAC_ASLEEP` in the app, and in MCP
  "@name is on your Mac (its name), which is asleep or offline. Open the Mac to reach it." The Mac pings every 25
  seconds and is taken as asleep after 60 without one, so this costs no wait.
- **A Mac that stops answering is given 8 seconds, once.** Its socket is then closed, so the next call is told at once;
  the Mac dials again when it wakes.
- **A change with no answer is `mac_uncertain` (504), never "failed"**, because it may have landed. It is never sent
  twice. Trying again with the same version is safe: it conflicts if the first one landed.
- `orient` lists the workspace among the others without asking the Mac.

## What is kept

The Mac's name, under its owner's account, told to that owner alone. No text, name or path of a note is stored or logged,
and the activity log, search index, mail and usage figures of cloud workspaces have no part in this. The socket's
attachment holds ids, the grant's id and two times.

## Limits, on purpose

- Search finds words, not meaning, and searching every workspace at once names this one as not searched.
- A note can't be moved between a Mac and the cloud in one step from an AI app, and a move does not rewrite links.
- A connection whose *own* workspace is on a Mac is told to connect to a cloud one and name it.
- A Mac with an older app has no such connection, and reads as one that hasn't connected yet.

## What a simplification would cost

Deciding from member rows, as the sharing relay does, refuses everybody: there are none. Answering any owner's socket
shows one person's Mac to another. Saying "failed" for a lost answer invites a second copy. Held by
`apps/mcp/test/ownMac.test.mjs`, `apps/mcp/test/localWorkspace.test.mjs`, `apps/mobile/__tests__/relayedNotes.test.ts` and
the `own` tests in `apps/desktop-tauri/crates/device-link/src/tests.rs`.
