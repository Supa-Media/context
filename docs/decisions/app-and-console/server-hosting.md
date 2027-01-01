# App and console: keeping a workspace on a server with no screen

### The runner hosts, with a sign-in kept to one workspace; the app asks for it from anywhere

*Asked for by Dev2, 2026-12-31 (SUPA-544): "linux hosting, super important for vps's, this should also work on the no gui
runner code only".* Until now only the desktop app could keep a workspace, so a server could not.

**It is the same hosting.** `apps/machine-runner/src/host.rs` uses the desktop app's own crates: the same store
(`engine`), the same move (`context-device-link`), the same outbound connection and the same gateway doors
(`/device-workspace/*`). How a move stays safe is in
[hosting-moves](../storage-and-credentials/hosting-moves.md) and who may open what is in
[local-workspace-reach](../gateway-protocol/local-workspace-reach.md). Nothing there changes.

**The app takes the window's place.** There is nobody in front of a server, so Settings, Hosting lists the owner's
servers beside Context Cloud and the computer it is open on, on any device. The app asks the gateway
(`POST /machines/app/host`), the gateway asks the computer on the connection it already holds (the `host` frame), and the
answer comes back the same way (`hosted`). One bounded step a call, as over the desktop's bridge. Only the computer's
own owner, and only for a shared workspace they own.

**Its access is a sign-in of its own, kept to one workspace.** The grant a computer is paired with opens no notes, and
still doesn't. For each workspace moved to it the runner makes the desktop's own sign-in request with one more scope,
`context:host`, and the owner's session approves that one request (`approveOwnMachineGrant` with `hosting`). The control
plane checks that the request is for that workspace and asks for exactly those scopes, because the server named it.

- `context:host` only takes away. A grant that carries it reaches the workspace it was made at, through the hosting doors,
  and is nobody at every other door: not MCP, not the app's routes, not another workspace (`apps/mcp/src/session.js`).
- It is never advertised in discovery: a client that asks for everything offered would lose the rest.
- Renewing it can't widen it, and a runner that is handed a wider one gives it back.
- It is given back after the notes return to the cloud, after a cancelled move, and after a day if nothing came of it.

Rejected: widening the paired grant (every computer that runs a bot would then hold a key to notes), and passing the
owner's own session to the server.

**With the system service, bots can't open the notes.** The grants and the notes are in the keeper's account
(`hosting/` in its state folder), which no bot's run and no person's own shell shares. The frame never reaches the
worker, and the worker may not send its answer. Run in a person's own account (`context-machine run`), the files are
that person's, as the desktop app's are.

**What would lose notes is refused.** `forget`, `leave`, an uninstall that deletes everything, and installing the system
service over a runner that keeps a workspace in the person's own account stop, and say to move it to Context Cloud first.
"Kept" is read from the folders, needs no connection, counts a switch nobody has heard the end of, and is also the answer
when they can't be read. Where the notes are and what is unfinished are answered from the same folders, so the app can
still say "Move here" to a server whose access was taken away.

**Only a press of the owner's gives a server access.** The app connects it for a review, a start or a try again. What a
server says of itself, a switch it claims is unfinished included, is asked about and never answered with an approval.

**Disconnecting the computer is not the same as taking its access away.** The runner stops, so the notes are safe but out
of reach until it is connected again. Its sign-in for a workspace stays on its disk and is listed on its own among the
owner's connections, where it can be ended: do both for a server that was lost.

An older runner doesn't say it `hosts` and isn't offered. An older gateway refuses the fact, so the gateway goes live
before a runner release.

Held by `apps/mcp/test/machineHost.test.mjs`, `apps/convex/__tests__/ownMachineGrant.test.ts`,
`apps/mobile/__tests__/serverDoor.test.ts` and `apps/machine-runner/src/host/tests.rs`, which takes a workspace to a
server and back through the gateway's real sign-in, route and workspace object.
