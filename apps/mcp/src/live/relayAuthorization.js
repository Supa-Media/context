/**
 * Whether a live relay (a presence or collaboration socket) may join: the
 * room's own authorization callback, re-derived from the grant and the live
 * privacy manifest on every join.
 */

import {
  accessForLiveGrant,
  hasScope,
  resolveSession,
  SCOPE_READ,
  storeForSession,
} from "../session.js";
import { canSee, effectiveVisibility, READS_AS_GUEST, readsAsChat } from "../privacy/engine.js";
import { takeEveryAccount, takePersonNames } from "../store/heldNames.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { authorizeLocalRelay, isLocal } from "./localTyping.js";
import { mayEditNote } from "../privacy/noteEdit.js";
import { collaborationHead } from "./collaborationHttp.js";
import { createControlPlane } from "../controlPlane.js";
import { presenceClientKey as livePresenceClientKey } from "./presence.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectExists } from "../storageLayout.js";

export const presenceClientKey = livePresenceClientKey;

/**
 * Re-authorize one speculative collaboration update without persisting it.
 *
 * The sender proves itself with the bearer carried by this frame. Recipients
 * are the bounded live roster and are re-checked by opaque grant id in one
 * control-plane request. The only bucket reads are the current privacy state,
 * logical existence, and collaboration head; update bytes never leave the
 * room and this path never writes the bucket.
 */
export async function authorizeLiveRelay(env, { sender, accessToken, documentId, recipients }) {
  const refused = { sender: false, recipients: new Set() };
  if (
    !sender || typeof sender !== "object" ||
    typeof sender.grantId !== "string" || !sender.grantId ||
    typeof sender.workspaceId !== "string" || !sender.workspaceId ||
    typeof sender.path !== "string" || !sender.path ||
    typeof sender.clientKey !== "string" || !sender.clientKey ||
    typeof documentId !== "string" || !documentId || documentId !== sender.documentId ||
    typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 4096 ||
    !Array.isArray(recipients) || recipients.length > 23
  ) {
    return refused;
  }

  const controlPlane = createControlPlane(env);
  let session;
  let store;
  try {
    session = await resolveSession(accessToken, sender.workspaceSlug || null, controlPlane);
    if (
      session.grantId !== sender.grantId || session.workspaceId !== sender.workspaceId ||
      !hasScope(session, SCOPE_READ) ||
      await presenceClientKey(session.actorClientId) !== sender.clientKey
    ) {
      return refused;
    }
  } catch {
    return refused;
  }

  const uniqueGrantIds = [...new Set(recipients.map((recipient) => recipient?.grantId))];
  if (uniqueGrantIds.some((grantId) => typeof grantId !== "string" || !grantId)) return refused;
  const recipientRows = () => (uniqueGrantIds.length > 0 ? controlPlane.resolveGrantSessions(sender.workspaceId, uniqueGrantIds) : Promise.resolve([]));

  try {
    // Kept on somebody's computer: that computer says who may read it and who may change it. Its room knows it by its id.
    if (isLocal(session)) return await authorizeLocalRelay(env, session, { noteId: sender.path, documentId, recipients, rows: await recipientRows() });
    store = await storeForSession(session, env, controlPlane);
  } catch {
    return refused;
  }

  let privacy;
  let head;
  let physicallyPresent;
  let rows;
  try {
    [privacy, head, physicallyPresent, rows] = await Promise.all([
      loadPrivacyState(store),
      collaborationHead(store, sender.path),
      objectExists(store, sender.path, { metadataOnly: true }),
      recipientRows(),
    ]);
  } catch {
    return refused;
  }
  if (
    privacy.error || !physicallyPresent || head?.status !== "active" || head.documentId !== documentId ||
    !canSee(sender.path, session.scope, privacy.rules, privacy.overrides, session.grantedGroups) ||
    !mayEditNote(session, sender.path, privacy.rules, privacy.overrides)
  ) {
    return refused;
  }
  // Resolve a possible logical-delete marker only after the freshly resolved
  // sender may see the note. Metadata-only probing above must never download a
  // hidden note body on behalf of a revoked or narrowed grant.
  try {
    if (!await objectExists(store, sender.path)) return refused;
  } catch {
    return refused;
  }

  const accessByGrant = new Map();
  for (let index = 0; index < uniqueGrantIds.length; index += 1) {
    const access = accessForLiveGrant(rows[index], sender.workspaceId);
    if (access?.grantId === uniqueGrantIds[index]) accessByGrant.set(access.grantId, access);
  }
  await nameRecipients(env, sender, rows, accessByGrant, privacy);
  const allowed = new Set();
  for (const recipient of recipients) {
    if (recipientMaySee(session, accessByGrant.get(recipient.grantId), sender.path, privacy)) allowed.add(recipient.id);
  }
  return { sender: true, recipients: allowed };
}

/**
 * On something held to named people, who is named is the workspace's own answer (`ws.members.names`): each recipient
 * keeps no name of a row the control plane gave them, and gets the ones the rows give them now. While the
 * workspace can't say, a recipient keeps what they joined with, as every read does (`heldNames.js`): dropping them here
 * would close a socket that joins again at once.
 */
async function nameRecipients(env, sender, rows, accessByGrant, privacy) {
  if (accessByGrant.size === 0 || !effectiveVisibility(sender.path, privacy.rules, privacy.overrides).startsWith("@#")) return;
  const userOf = new Map(rows.filter((row) => typeof row?.userId === "string").map((row) => [row.grantId, row.userId]));
  const asked = [...new Set([...accessByGrant.keys()].map((grantId) => userOf.get(grantId)).filter((userId) => userId !== undefined))];
  const members = workspaceClient(env, sender.workspaceId)?.members;
  const guests = [...accessByGrant.values()].filter((access) => access.grantedGroups.has(READS_AS_GUEST));
  let people;
  let everyAccount;
  try {
    [people, everyAccount] = await Promise.all([
      asked.length === 0 ? [] : members?.names(asked).then((answer) => answer?.people),
      guests.length === 0 ? null : members?.everyAccount().then((answer) => answer?.everyAccount),
    ]);
  } catch {
    return;
  }
  // A reader of the pinned workspace is no member: they hold what every account was given there.
  for (const access of guests) takeEveryAccount(access.grantedGroups, everyAccount);
  if (!Array.isArray(people)) return;
  const byUser = new Map(people.map((person) => [person.userId, person]));
  for (const access of accessByGrant.values()) if (!access.grantedGroups.has(READS_AS_GUEST)) takePersonNames(access.grantedGroups, byUser.get(userOf.get(access.grantId)));
}

/**
 * Whether one recipient's live grant may receive a sender's update to `path`, judged by the sender's rules.
 *
 * A Tex guest chat's rules are read for the chat alone (`session.js` `grantedGroupsOf`), so they can't judge anyone
 * else's reach: its keystrokes reach only a reader who sees everything, and the rest get the saved note.
 */
export function recipientMaySee(senderSession, access, path, privacy) {
  if (!access || !hasScope(access, SCOPE_READ)) return false;
  if (readsAsChat(senderSession?.grantedGroups) && access.scope !== "private") return false;
  return canSee(path, access.scope, privacy.rules, privacy.overrides, access.grantedGroups);
}
