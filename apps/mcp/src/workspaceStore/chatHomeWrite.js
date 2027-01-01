/**
 * `ws.write.chatHome`: a group chat's home, made and kept in the workspace object
 * (`docs/decisions/texting-assistant/chat-homes.md`). The control plane knows who is in a chat; this object holds the
 * home's folders, who opens them, and which chat's key its words name, and changes all three in one transaction.
 *
 * `{words, chat, people, at, folders?, standing?, actor: {userId}}`. With `folders` (the names inside a home) what is missing is stood
 * up. Without them nothing is made: a chat whose people only left. Either way the home's folder is private and names
 * exactly `people`, each to edit. Asking again changes nothing.
 *
 * `at` orders a chat's asks: the control plane gives each change of its people a higher one, and only the same ask again
 * has the same. One older than the last kept is refused, so a late ask never puts back somebody who has left since. `standing` says the chat had this home before: without it, words
 * whose folder stands here and name no chat are refused, so a new chat never takes over a home. Answers `{ok, noteId}`, the token the home's folder is
 * granted by, or `null` where there is no home and none was asked for.
 *
 * Refused: `NOT_READY` (no access set to decide by, or one that says nothing of the chat homes), `NOT_FOUND` (a
 * workspace that seals no homes), `TAKEN` (the words are another chat's, or a file's), `OLDER`.
 */

import { CHAT_HOMES_FOLDER } from "./accessRows.js";
import { CHAT_HOMES_CLIENT_ID, judgingSet, MAX_GRANTEES, writeAccess } from "./accessWrite.js";
import { treeOps } from "./treeOps.js";
import { WriteOpRefused } from "./writeRefusal.js";

const WORDS = /^[a-z]+(?:-[a-z]+){2}$/;
const KEY = /^[0-9a-f]{64}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{1,64}$/;
const FOLDER = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_FOLDERS = 64;

const refuse = (code) => ({ answer: { ok: false, code }, change: null, narrows: false });
const listOf = (value, pattern, most) => Array.isArray(value) && value.length <= most && value.every((entry) => typeof entry === "string" && pattern.test(entry));

function chatHome(ctx, body) {
  const { words, chat, people, at, folders, actor } = body;
  if (typeof words !== "string" || !WORDS.test(words)) throw new WriteOpRefused("a home is named with three words");
  if (typeof chat !== "string" || !KEY.test(chat)) throw new WriteOpRefused("a home names its chat's key");
  if (!listOf(people, ACCOUNT, MAX_GRANTEES)) throw new WriteOpRefused("a home names its people's accounts");
  if (!Number.isSafeInteger(at) || at <= 0) throw new WriteOpRefused("a home's people are as they were at a time");
  if (folders !== undefined && !listOf(folders, FOLDER, MAX_FOLDERS)) throw new WriteOpRefused("a home's folders are plain names");
  if (typeof actor?.userId !== "string" || !ACCOUNT.test(actor.userId)) throw new WriteOpRefused("a home names who it is made for");

  if (judgingSet(ctx) === null) return refuse("NOT_READY");
  if (ctx.access.sealsChats() !== true) return refuse("NOT_FOUND");
  const homes = ctx.access.chatHomes();
  if (homes === null) return refuse("NOT_READY");
  if (Object.hasOwn(homes, words) && homes[words] !== chat) return refuse("TAKEN");

  const home = `${CHAT_HOMES_FOLDER}/${words}`;
  const before = ctx.lookupLive(home);
  if (before !== null && (before.kind !== "folder" || (!Object.hasOwn(homes, words) && body.standing !== true))) return refuse("TAKEN");
  if (at < ctx.access.chatHomeAt(words)) return refuse("OLDER");
  // Kept before anything is made too: a chat whose people leave before its first ask lands.
  ctx.access.nameChatHome(words, chat, at);
  if (before === null && folders === undefined) return { answer: { ok: true, noteId: null }, change: null, narrows: false };

  const ops = treeOps(ctx.sql, { mintId: ctx.mintId });
  const made = [];
  for (const path of folders === undefined ? [] : [home, ...folders.map((name) => `${home}/${name}`)]) {
    const stood = ops.createFolder({ path, now: ctx.now });
    // Thrown, so the folders already stood in this call are taken back with it.
    if (stood.ok !== true) throw new WriteOpRefused("a file stands where a home's folder goes");
    made.push(...stood.folders);
  }

  // The one way a row is opened, so a home is judged, rendered and told of like any other grant.
  const opened = writeAccess(ctx, {
    path: home,
    kind: "folder",
    base: "private",
    grantees: [...new Set(people)].map((id) => ({ kind: "user", id, role: "edit" })),
    workspaceKind: "shared",
    actor: { role: "owner", userId: actor.userId, clientId: CHAT_HOMES_CLIENT_ID },
  });
  if (opened.answer.ok !== true) throw new WriteOpRefused(`a home's people were refused: ${opened.answer.code}`);

  const row = ctx.rows.byPath(home);
  const folderRows = made.map(({ id, noteId, path, role, at }) => ({ id, noteId, path, role, at }));
  const tree = folderRows.length === 0 ? [] : [{ op: "tree", record: { moves: [], folders: folderRows, removed: [], trash: false }, objectAt: Math.max(...folderRows.map((each) => each.at)) }];
  return {
    answer: { ok: true, noteId: row.noteId ?? row.id },
    changes: [...tree, ...(opened.change ? [opened.change] : [])],
    narrows: false,
    ...(opened.rules === true ? { rules: true } : {}),
  };
}

export const CHAT_HOME_WRITE_OPS = Object.freeze({ "ws.write.chatHome": chatHome });
