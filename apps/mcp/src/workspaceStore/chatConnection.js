/**
 * A Tex group chat's connection, kept in the object of the person it acts as
 * (`docs/decisions/identity-and-access/access-in-objects.md`, "A group chat's connection"). The control plane decides
 * what one turn may read as it mints the turn's token, and this object answers that token's session whole: the chat, its
 * home in the pinned workspace and each workspace it reaches, with the people it is judged by. The person's own `reach`
 * is never read for it.
 *
 * What it reaches is as the control plane last put it, for the token's fifteen minutes at most: a chat somebody joined or
 * left, or that was muted, is put again under the same key, read anew or ended. Who is still a member is asked at every
 * open: each workspace answers for the row's `people` or `readers` (`store/heldNames.js`), and somebody who left closes it.
 *
 * One row a token, not one a grant: a job's report mints while the turn that asked still runs, and neither may cut the
 * other off or change what it reads.
 */

import { READS_AS_CHAT } from "../privacy/engine.js";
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
const CHAT_NAME = READS_AS_CHAT.slice(1);
/** The names a home is read with: as a chat, its one note, and that note to change (`textGroupHomeOnly.ts` `homeOnlyRows`). */
function readsHomeAlone(names) {
  const [note, ...more] = names.filter((name) => name !== CHAT_NAME && !name.endsWith("!edit"));
  return note !== undefined && more.length === 0 && names.length === 3 && names.includes(CHAT_NAME) && names.includes(`${note}!edit`);
}
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The session a kept chat connection answers, worded as a person's (`personRows.js` `sessionFor`). */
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
 * this object keeps is what a request would be served with, and then held to a chat's own shape: it holds
 * names only in its home, or in the setup row of a chat that works on one workspace, and beyond those reaches only shared
 * workspaces and the asker's own.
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
  if (!session.workspaces.some((entry) => entry.workspaceId === checked.workspaceId)) refuse("a chat's connection reaches the workspace it was made at");
  if (new Set(workspaces.map((entry) => entry.workspaceId)).size !== workspaces.length) refuse("a chat reaches a workspace once");
  const homes = session.workspaces.filter((entry) => entry.homeOnly === true);
  if (homes.length + workspaces.length - session.workspaces.length > 1) refuse("a chat has one home");
  if (homes.some((home) => home.chatHome === undefined || !readsHomeAlone(home.grantedNames))) refuse("a chat's home names its folder and its note, and nothing else");
  const pin = session.setupReach;
  if (pin !== null) {
    if (pin.kind !== "shared" || pin.role === "owner" || pin.people !== undefined || pin.readers !== undefined) refuse("a chat's home or setup is never held as an owner, or judged by a room");
    if (pin.chatHome !== undefined && !pin.grantedNames.includes(CHAT_NAME)) refuse("a chat reads its home as a chat");
  }
  for (const other of session.workspaces) {
    if (other.homeOnly === true) continue;
    if (other.chatHome !== undefined || other.grantedNames.length > 0) refuse("a chat holds no names outside its home");
    if (other.askerOwn !== true && (other.kind !== "shared" || (other.people === undefined && other.readers === undefined))) refuse("a workspace a chat reads says who it is read for");
  }
  return { ...checked, chat };
}
