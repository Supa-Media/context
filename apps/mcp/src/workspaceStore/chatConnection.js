/**
 * A Tex group chat's connection, kept in the object of the person it acts as
 * (`docs/decisions/identity-and-access/access-in-objects.md`, "A group chat's connection"). The control plane decides
 * what one turn may read as it mints the turn's token, and this object answers that token's session whole: the chat, its
 * home in the pinned workspace and each workspace it reaches, with the people it is judged by. The person's own `reach`
 * is never read for it.
 *
 * What it reaches is fixed for the token's fifteen minutes. Who is still a member is not: each workspace answers for the
 * row's `people` or `readers` as it is opened (`store/heldNames.js`), and somebody who left closes it.
 *
 * One row a token, not one a grant: a job's report mints while the turn that asked still runs, and neither may cut the
 * other off or change what it reads.
 */

import { normalizeSession } from "../sessionPayload.js";
import { AccessRowRefused, checkConnectionRow } from "./access.js";

export const TEXTS_GROUP_CLIENT_ID = "context_texts_group";
/** A chat connection's own key here; the grant it was minted under is `chat.grantId`. */
export const CHAT_GRANT_PREFIX = "chat_";
/** The longest a chat's token lives, with a minute for two clocks that differ. */
const MAX_TOKEN_MS = 16 * 60 * 1000;
const MAX_CHAT_BYTES = 256 * 1024;
const SCOPES = new Set(["context:read", "context:write"]);

const refuse = (why) => {
  throw new AccessRowRefused(why);
};
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The session a kept chat connection answers, as `/gateway/session` words one. */
export function chatSessionFor(connection, actorUserId, flags = []) {
  const { chat } = connection;
  return {
    grantId: chat.grantId,
    clientId: connection.clientId,
    clientName: connection.clientName,
    actorUserId,
    scopes: connection.scopes,
    workspaces: chat.workspaces,
    defaultWorkspaceId: connection.workspaceId,
    expiresAt: connection.expiresAt,
    toolsListedAt: null,
    texChatId: chat.key,
    ...(chat.taggerId === undefined ? {} : { texTaggerId: chat.taggerId, ...(chat.taggerStaff === true ? { texTaggerStaff: true } : {}) }),
    ...(chat.stagingChat === undefined ? {} : { texStagingChat: chat.stagingChat }),
    ...(chat.labChat === undefined ? {} : { texLabChat: chat.labChat }),
    flags,
  };
}

/**
 * A chat connection as it is kept, or refused. Read once by the rules every session is (`normalizeSession`), so what
 * this object keeps is what a request would be served with, and then held to a chat's own shape: its home first, and
 * beyond it only shared workspaces and the asker's own, never one held as its owner by a personal row.
 */
export function checkChatConnection(row, now = Date.now()) {
  const checked = checkConnectionRow(row);
  if (checked.clientId !== TEXTS_GROUP_CLIENT_ID) refuse("only a group chat's connection carries a chat");
  if (checked.tokenHash === null || checked.grantId !== `${CHAT_GRANT_PREFIX}${checked.tokenHash.slice(0, 32)}`) refuse("a chat's connection is keyed by its token");
  if (checked.expiresAt > now + MAX_TOKEN_MS) refuse("a chat's token lives fifteen minutes");
  if (!checked.scopes.every((scope) => SCOPES.has(scope))) refuse("a chat never holds more than reading and writing");
  const given = row.chat;
  if (!plain(given) || !Array.isArray(given.workspaces) || new TextEncoder().encode(JSON.stringify(given)).length > MAX_CHAT_BYTES) refuse("a chat's connection carries its chat");
  const { grantId, key, workspaces, taggerId, taggerStaff, stagingChat, labChat } = given;
  if (typeof grantId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(grantId)) refuse("a chat's connection names its grant");
  const chat = {
    grantId,
    key,
    workspaces,
    ...(taggerId === undefined ? {} : { taggerId, ...(taggerStaff === true ? { taggerStaff: true } : {}) }),
    ...(stagingChat === undefined ? {} : { stagingChat }),
    ...(labChat === undefined ? {} : { labChat }),
  };
  let session;
  try {
    session = normalizeSession(chatSessionFor({ ...checked, chat }, "reader"));
  } catch {
    refuse("not a chat's session");
  }
  if (session.texChatId === undefined || (taggerId !== undefined && session.texTaggerId === undefined)) refuse("a chat's connection names its chat");
  const [home, ...others] = session.workspaces;
  if (home.homeOnly !== true || home.chatHome === undefined || home.workspaceId !== checked.workspaceId) refuse("a chat's connection starts at its home");
  for (const other of others) {
    if (other.workspaceId === home.workspaceId || other.homeOnly === true || other.chatHome !== undefined || other.grantedNames.length > 0) refuse("a chat reads its home once, and holds no names elsewhere");
    if (other.askerOwn !== true && (other.kind !== "shared" || (other.people === undefined && other.readers === undefined))) refuse("a workspace a chat reads says who it is read for");
  }
  // Nothing left out quietly: a setup row would be read by other rules (`sessionPayload.js`).
  if (session.workspaces.length !== workspaces.length) refuse("a chat's connection carries no setup");
  return { ...checked, chat };
}
