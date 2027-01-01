/**
 * The names a workspace's rows give the person reading: a note or folder they were named on, by account, address or
 * group. The rows live in the workspace's own object and nowhere else, so the session, which the person's object or the
 * control plane made, can't know them: `ws.open` answers them (`workspaceStore/rowNames.js` `held`) and they are laid
 * on the session here, before anything is judged by it.
 *
 * Only on a session that reads as that person (`readsAsPerson`), the ones their names were always given to
 * (`personRows.js` `holdsGrantedNames`). A group chat reads by what all of its people hold (`takeRoom`), a seat run and Context's
 * own clients by none, and a guest or a Tex guest chat by other rules: a name given to any of them would open the
 * person's own notes to somebody else.
 */

import { readsByOtherRules } from "../live/readerNames.js";
import { NOTE_RUN_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { roomReading } from "../session.js";
import { READS_AS_GUEST } from "../privacy/engine.js";
import { ROW_NAME_PATTERN } from "../privacy/rowAccess.js";
import { withEveryAccount } from "../workspaceStore/chatRules.js";
import { holdsGrantedNames } from "../workspaceStore/personRows.js";

/** Whether `session` reads as the person it names, with everything shared with them. */
export function readsAsPerson(session) {
  if (typeof session?.actorUserId !== "string" || session.actorUserId === "") return false;
  if (typeof session.actorClientId !== "string") return false;
  // A run in a note is the person's own app session, only signed as Tex (`tools/noteRunTurn.js`).
  if (!holdsGrantedNames(session.actorClientId) && session.actorClientId !== NOTE_RUN_CLIENT_ID) return false;
  if ((session.room ?? null) !== null || session.askerOwn === true || typeof session.texChatId === "string") return false;
  if (session.setupRead === true || session.seatRun !== undefined) return false;
  return !readsByOtherRules(session);
}

/**
 * Lay `names` (`@#<id>`, `@#<id>!edit`) on a session that reads as its person. Its set is its own (`grantedGroupsOf`).
 * With `whole` they are all the person has here, so a row's name the session brought goes: it was copied from the
 * control plane's rows, which don't hear that somebody was taken off a note, or may only view it now. `unsure` are the
 * names the rows can't resolve for this person: one of those stays when the session brought it.
 */
export function takeHeldNames(session, names, whole = false, unsure = []) {
  if (!Array.isArray(names) || !(session?.grantedGroups instanceof Set) || !readsAsPerson(session)) return;
  if (whole) for (const name of session.grantedGroups) if (ROW_NAME_PATTERN.test(name.slice(1)) && !unsure.includes(name)) session.grantedGroups.delete(name);
  for (const name of names) {
    if (typeof name === "string" && name.startsWith("@") && ROW_NAME_PATTERN.test(name.slice(1))) session.grantedGroups.add(name);
  }
}

/**
 * `held` (`@name` each) with every row's name put right by the workspace's own answer about that person
 * (`bindingRows.js` `peopleAnswer`): only the names it gives, and the brought ones it can't resolve for them. Nobody
 * asked about, and nobody who is no member, holds any; while the rows can't say, a member keeps what was brought.
 */
export function takePersonNames(held, person) {
  if (typeof person?.role === "string" && !Array.isArray(person.names)) return;
  const unsure = new Set(person?.unsure ?? []);
  for (const name of held) if (ROW_NAME_PATTERN.test(name.slice(1)) && !unsure.has(name)) held.delete(name);
  for (const name of person?.names ?? []) if (typeof name === "string" && name.startsWith("@") && ROW_NAME_PATTERN.test(name.slice(1))) held.add(name);
}

/**
 * What every account may open in the pinned workspace (`@#<id>` each), laid on the names of somebody who reads it as a
 * guest: all such a reader holds there, so any other row's name was brought and goes. Nothing while the rows can't say.
 */
export function takeEveryAccount(held, everyAccount) {
  if (!Array.isArray(everyAccount) || !held.has(READS_AS_GUEST)) return;
  replace(held, new Set([...[...held].filter((name) => name === READS_AS_GUEST || !name.startsWith("@#")), ...everyAccount]));
}

/** The same for a session that reads as a guest, or as a chat beside its home there. */
export function takeOpenToAll(session, everyAccount) {
  if (!Array.isArray(everyAccount)) return;
  if (Array.isArray(session.chatNames)) session.chatNames = withEveryAccount(session.chatNames, everyAccount);
  else if (session.grantedGroups instanceof Set) takeEveryAccount(session.grantedGroups, everyAccount);
}

/** The row of `session`'s own workspace that carries a group chat's people, or null where it reads as no room. */
function roomRow(session) {
  if ((session?.room ?? null) === null || session.askerOwn === true) return null;
  const row = (session.workspaces ?? []).find((entry) => entry.workspaceId === session.workspaceId);
  return Array.isArray(row?.people) && row.people.length > 0 && row.askerOwn !== true ? row : null;
}

/** The row a group chat reads for people it doesn't judge each note by (a chat with a guest), or null. */
function readersRow(session) {
  if (typeof session?.texChatId !== "string" || (session.room ?? null) !== null) return null;
  const row = (session.workspaces ?? []).find((entry) => entry.workspaceId === session.workspaceId);
  return Array.isArray(row?.readers) && row.readers.length > 0 ? row : null;
}

/** The people a group chat's session is judged by, for `ws.open` to answer about, or null for every other session. */
export function roomAsked(session) {
  return roomRow(session)?.people.map((person) => person.userId) ?? readersRow(session)?.readers.map((reader) => reader.userId) ?? null;
}

/** Whether everybody a row is read for is a member still, and none of them now below the role they held as it was put; whoever the turn acts as is one of them, at the row's own role or above. */
const RANK = { member: 0, editor: 1, owner: 2 };
function readersStand(row, answer, actorUserId) {
  if (!Array.isArray(answer) || answer.length !== row.readers.length) return false;
  if (!answer.some((person) => person?.userId === actorUserId && RANK[person.role] >= RANK[row.role])) return false;
  return row.readers.every((reader, at) => answer[at]?.userId === reader.userId && RANK[answer[at].role] >= RANK[reader.role]);
}

/**
 * Judge a group chat's session by its people as the workspace holds them now (`bindingRows.js` `peopleAnswer`): each
 * keeps the names the rows can't know (a group's, a handle) and the ones they can't resolve for them, and every other
 * row's name is the rows' own answer. The control plane's copy of the rows says neither who was named since nor who was
 * taken off. False, and nothing opens, when somebody is no longer a member, or no longer an owner where the session
 * was given an owner's reading, or the asker may no longer write. While the rows can't say (`names` absent) the session keeps what it brought.
 */
export function takeRoom(session, answer) {
  const read = readersRow(session);
  if (read !== null) return readersStand(read, answer, session.actorUserId);
  const row = roomRow(session);
  if (row === null || !Array.isArray(answer) || answer.length !== row.people.length) return false;
  const people = [];
  for (const [at, person] of row.people.entries()) {
    const now = answer[at];
    if (now?.userId !== person.userId || typeof now.role !== "string") return false;
    if (person.tier === "private" && now.role !== "owner") return false;
    if (person.userId === session.actorUserId && person.role !== "member" && now.role === "member") return false;
    if (!Array.isArray(now.names)) {
      people.push(person);
      continue;
    }
    const bare = (names) => names.filter((name) => typeof name === "string" && name.startsWith("@")).map((name) => name.slice(1)).filter((name) => ROW_NAME_PATTERN.test(name));
    const unsure = new Set(bare(now.unsure ?? []));
    const kept = person.grantedNames.filter((name) => !ROW_NAME_PATTERN.test(name) || unsure.has(name));
    people.push({ ...person, grantedNames: [...new Set([...kept, ...bare(now.names)])] });
  }
  const reading = roomReading({ ...row, people }, session.actorUserId, session.grantScopes);
  replace(session.grantedGroups, reading.grantedGroups);
  if (reading.asker !== null && session.room.asker !== null) replace(session.room.asker.grantedGroups, reading.asker.grantedGroups);
  return true;
}

/**
 * `from`'s names as its store's open left them, laid on `to`: another session of the same request for the same workspace,
 * which takes the store already opened and so is never told them itself (`http/contextOpener.js`). Only where both read
 * the same way.
 */
export function shareHeldNames(from, to) {
  if (from === to || from.workspaceId !== to.workspaceId || from.actorUserId !== to.actorUserId) return;
  const rooms = [roomRow(from), roomRow(to)];
  if (rooms.every((row) => row !== null)) {
    if (from.room.asker !== null && to.room.asker !== null) replace(to.room.asker.grantedGroups, from.room.asker.grantedGroups);
  } else if (rooms.some((row) => row !== null)) return;
  else if (isGuest(from) && isGuest(to)) {
    if (Array.isArray(from.chatNames) !== Array.isArray(to.chatNames)) return;
    if (Array.isArray(from.chatNames)) to.chatNames = [...from.chatNames];
  } else if (!readsAsPerson(from) || !readsAsPerson(to)) return;
  replace(to.grantedGroups, from.grantedGroups);
}

/** Whether a session holds what every account may open beside anything else: a guest, or a chat with that in its names. */
function isGuest(session) {
  return (Array.isArray(session.chatNames) ? session.chatNames : [...(session.grantedGroups ?? [])]).includes(READS_AS_GUEST);
}

/** `set` made to hold what `next` does. */
function replace(set, next) {
  set.clear();
  for (const name of next) set.add(name);
}
