/**
 * Which of this workspace's bots keep a store of their own (`botStore.js`, SUPA-367): one row a bot, by the note id of
 * its card, so a rename or a move of the card keeps the bot's chats and a name one bot gave up never opens them to
 * the next bot to take it. The rows say where the stores are, for Download as folders and for deleting the workspace;
 * a store's words are never here.
 *
 * - `ws.botstore.open {bot, handles, ...reader}` → `{served, bot}`: the id of the bot that signs `bot`, written down as
 *   having a store. Only for the bot's own person: its card says so (`cardOwner`), and `handles` are the names the
 *   gateway's session answers to, never something a caller sent. Null for anyone else's bot, a bot with no card, or
 *   a card the reader may not open, with nothing said of which.
 * - `ws.botstore.list {handles, ...reader}` → `{served, bots: [{bot, name, path, mine}]}`: the stores this reader may
 *   take a copy of. The workspace's owner, reading as one, gets every store, one whose card is gone included; anyone
 *   else gets their own bots' only. A bot's chats hold what it read as its person, so seeing the card is not enough.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { HOMES } from "./api.js";
import { callTexStore, texStoreStub } from "../texStore/wire.js";

const { cardByMailName, cardMailName, cardOwner } = botFolders;

const OPEN = "ws.botstore.open";
const LIST = "ws.botstore.list";
export const isBotStoreOp = (op) => op === OPEN || op === LIST;
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bot_stores (bot TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)";
const BOT_ID = /^[A-Za-z0-9_-]{1,64}$/;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const plain = (handle) => String(handle ?? "").trim().replace(/^@/, "").toLowerCase();

function storesOf(sql) {
  sql.exec(SCHEMA);
  // full-scan-ok: one row a bot that has a store, read whole by a download or a workspace's deletion
  return all(sql.exec("SELECT bot, name FROM ws_bot_stores ORDER BY bot"));
}

/** The live cards of the bots whose person answers to one of `handles`. */
function cardsOf(store, handles) {
  const mine = new Set((Array.isArray(handles) ? handles : []).map(plain).filter((handle) => handle !== ""));
  return (store.areaRoutines?.bots?.cards?.() ?? []).filter((card) => mine.has(plain(cardOwner(card))));
}

function openStore(store, { bot, handles }, judge) {
  const card = typeof bot === "string" && bot !== "" ? cardByMailName(cardsOf(store, handles), bot) : null;
  const row = card === null ? null : store.rows.byPath(card.path);
  if (row === null || !judge.sees(row) || !BOT_ID.test(row.noteId ?? "")) return null;
  const name = cardMailName(card);
  store.sql.exec(SCHEMA);
  if (all(store.sql.exec("SELECT name FROM ws_bot_stores WHERE bot = ?", row.noteId))[0]?.name !== name) {
    store.sql.exec("INSERT INTO ws_bot_stores (bot, name, at) VALUES (?, ?, ?) ON CONFLICT (bot) DO UPDATE SET name = excluded.name", row.noteId, name, Date.now());
  }
  return row.noteId;
}

function listStores(store, { handles }, judge) {
  const owns = judge.clearance?.scope === "private";
  const mine = new Set(cardsOf(store, handles).map((card) => card.path));
  return storesOf(store.sql).flatMap(({ bot, name }) => {
    const row = store.rows.byNoteId(bot);
    const own = row !== null && mine.has(row.path) && judge.sees(row);
    return owns || own ? [{ bot, name, path: row?.path ?? null, mine: own }] : [];
  });
}

/** One of the two ops. Only a member's call, and only where the notes live in this object, so a card is read as it is now. */
export function serveBotStores(store, op, fields, judge) {
  if (store.rows.home() !== HOMES.OBJECT || fields.audience !== "member" || judge.clearance === null) return { served: false };
  return op === OPEN ? { served: true, bot: openStore(store, fields, judge) } : { served: true, bots: listStores(store, fields, judge) };
}

/**
 * Every bot store of a workspace being deleted, emptied: answers how many could not be, so the workspace's own wipe
 * fails and is asked again. An emptied one leaves the list, and one that fails never holds back the next.
 */
export async function wipeBotStores(sql, env, workspaceId) {
  let left = 0;
  for (const { bot } of storesOf(sql)) {
    try {
      await callTexStore(texStoreStub(env, { bot: `${workspaceId}:${bot}` }), "wipe");
      sql.exec("DELETE FROM ws_bot_stores WHERE bot = ?", bot);
    } catch {
      left += 1;
    }
  }
  return left;
}
