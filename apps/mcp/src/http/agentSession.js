/**
 * The session at the agents' door (`/mcp`, Tex's door): the one place besides a run's start where a bot's own run holds
 * its own folder's name (`session.js` `ownFolderNames`, `docs/decisions/privacy-and-sharing/bots-own-folder.md`), and
 * only the folder recorded for this token as its run started (`workspaceStore/runFolders.js`).
 */
import { sha256Hex } from "../controlPlane/client.js";
import { ownFolderName, ownFoldersOf } from "../privacy/engine.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { resolvePresentedSession } from "./presentedToken.js";

/** `session` holding no own folder but the one its run was started from; none where that can't be read. */
export async function confirmOwnFolder(session, env, { client = workspaceClient } = {}) {
  const claimed = ownFoldersOf(session.grantedGroups);
  if (claimed.length === 0) return session;
  const kept = await Promise.resolve()
    .then(async () => client(env, session.workspaceId).runFolder.of({ run: await sha256Hex(session.accessToken) }))
    .then((answer) => answer?.folder ?? null, () => null);
  // The set is this session's own (`grantedGroupsOf` makes one a request), and no store is open on it yet.
  for (const folder of claimed) if (folder !== kept) session.grantedGroups.delete(ownFolderName(folder));
  return session;
}

/** `resolvePresentedSession` for a call to the agents' tools. Same refusals. */
export async function resolveAgentSession(request, { slug, controlPlane, env, seatRun = false }) {
  return await confirmOwnFolder(await resolvePresentedSession(request, { pathToken: null, path: "/mcp", slug, controlPlane, ownFolder: true, seatRun }), env);
}
