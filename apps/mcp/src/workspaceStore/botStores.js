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
 *
 * A bot's store is emptied when its card is deleted for good, never while the card is only in the trash, where a
 * restore must find the bot with its chats. The erase that empties the trash marks the bot (`noteErasedBots`) in its own
 * transaction, and the object's alarm empties the store (`erasedBotStores`), trying again until it has.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { BOT_FORGET_METHOD } from "../../../../packages/shared/src/texContract/botDoor.cjs";
import { HOMES } from "./api.js";
import { dropBotSpend } from "./botSpend.js";
import { sendBackoff } from "./sendBackoff.js";
import { callTexStore, texStoreStub } from "../texStore/wire.js";

const { cardByMailName, cardMailName, cardOwner } = botFolders;

const OPEN = "ws.botstore.open";
const LIST = "ws.botstore.list";
export const isBotStoreOp = (op) => op === OPEN || op === LIST;
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bot_stores (bot TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL, erased INTEGER)";
const BOT_ID = /^[A-Za-z0-9_-]{1,64}$/;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const plain = (handle) => String(handle ?? "").trim().replace(/^@/, "").toLowerCase();

function storesOf(sql) {
  sql.exec(SCHEMA);
  // full-scan-ok: one row a bot that has a store, read whole by a download or a workspace's deletion
  return all(sql.exec("SELECT bot, name, erased FROM ws_bot_stores ORDER BY bot"));
}

/** The live cards of the bots whose person answers to one of `handles`. */
function cardsOf(store, handles) {
  const mine = new Set((Array.isArray(handles) ? handles : []).map(plain).filter((handle) => handle !== ""));
  return (store.areaRoutines?.bots?.cards?.() ?? []).filter((card) => mine.has(plain(cardOwner(card))));
}

/** `{bot, props}` for the person's own bot that signs `bot`, its row written down; null for anything else. */
export function openStore(store, { bot, handles }, judge) {
  const card = typeof bot === "string" && bot !== "" ? cardByMailName(cardsOf(store, handles), bot) : null;
  const row = card === null ? null : store.rows.byPath(card.path);
  if (row === null || !judge.sees(row) || !BOT_ID.test(row.noteId ?? "")) return null;
  const name = cardMailName(card);
  store.sql.exec(SCHEMA);
  if (all(store.sql.exec("SELECT name FROM ws_bot_stores WHERE bot = ?", row.noteId))[0]?.name !== name) {
    store.sql.exec("INSERT INTO ws_bot_stores (bot, name, at) VALUES (?, ?, ?) ON CONFLICT (bot) DO UPDATE SET name = excluded.name", row.noteId, name, Date.now());
  }
  return { bot: row.noteId, props: card.props ?? {} };
}

function listStores(store, { handles }, judge) {
  const owns = judge.clearance?.scope === "private";
  const mine = new Set(cardsOf(store, handles).map((card) => card.path));
  return storesOf(store.sql).flatMap(({ bot, name, erased }) => {
    if (erased !== null) return [];
    const row = store.rows.byNoteId(bot);
    const own = row !== null && mine.has(row.path) && judge.sees(row);
    return owns || own ? [{ bot, name, path: row?.path ?? null, mine: own }] : [];
  });
}

/** One of the two ops. Only a member's call, and only where the notes live in this object, so a card is read as it is now. */
export function serveBotStores(store, op, fields, judge) {
  if (store.rows.home() !== HOMES.OBJECT || fields.audience !== "member" || judge.clearance === null) return { served: false };
  return op === OPEN ? { served: true, bot: openStore(store, fields, judge)?.bot ?? null } : { served: true, bots: listStores(store, fields, judge) };
}

/**
 * Tex forgets the bot: its work list, run records and helpers' reports (`botDoor.cjs` `BOT_FORGET_METHOD`). Throws unless
 * Tex says it did, so the bot stays listed and is asked about again. A deployment with no Tex has nothing to forget.
 */
async function forgetInTex(env, workspaceId, bot) {
  if (env?.TEXTING === undefined || env.TEXTING === null) return;
  const answer = await env.TEXTING[BOT_FORGET_METHOD]({ workspaceId, botId: bot });
  if (answer?.ok !== true) throw new Error("not forgotten");
}

/** Tex forgets this person's own work list, as `forgetInTex` does a bot's. Named by their personal workspace alone; one that has none answers the same. */
export async function forgetPersonInTex(env, workspaceId) {
  if (env?.TEXTING === undefined || env.TEXTING === null) return;
  const answer = await env.TEXTING[BOT_FORGET_METHOD]({ person: { workspaceId } });
  if (answer?.ok !== true) throw new Error("not forgotten");
}

/** Empty one bot's store, have Tex forget it, and take it off the list; throws, leaving it listed, when either could not be done. */
async function emptyStore(sql, env, workspaceId, bot) {
  await callTexStore(texStoreStub(env, { bot: `${workspaceId}:${bot}` }), "wipe");
  await forgetInTex(env, workspaceId, bot);
  dropBotSpend(sql, bot);
  sql.exec("DELETE FROM ws_bot_stores WHERE bot = ?", bot);
}

/** Files erased from the trash for good (`ws.write.erase`), in that erase's own transaction: a bot whose card is among them is marked. */
export function noteErasedBots(sql, files, now) {
  const erased = new Set(files.map((file) => file.noteId));
  for (const { bot, erased: at } of storesOf(sql)) {
    if (at === null && erased.has(bot)) sql.exec("UPDATE ws_bot_stores SET erased = ? WHERE bot = ?", now, bot);
  }
}

/** The alarm's part: the stores of bots whose cards were deleted for good, emptied, and tried again later when one could not be. */
export function erasedBotStores(sql, env, rows) {
  const retry = sendBackoff();
  const owed = () => storesOf(sql).filter((held) => held.erased !== null);
  return {
    wake: () => (owed().length > 0 ? (retry.at() ?? Date.now()) : null),
    async run() {
      let left = 0;
      for (const { bot } of owed()) {
        // A card that is back under its own id keeps its chats, however it came back.
        if (rows.byNoteId(bot) !== null) sql.exec("UPDATE ws_bot_stores SET erased = NULL WHERE bot = ?", bot);
        else await emptyStore(sql, env, rows.workspaceId(), bot).catch(() => (left += 1));
      }
      if (left > 0) retry.failed(Date.now());
      else retry.cleared();
    },
  };
}

/**
 * Every bot store of a workspace being deleted, emptied: answers how many could not be, so the workspace's own wipe
 * fails and is asked again. An emptied one leaves the list, and one that fails never holds back the next.
 */
export async function wipeBotStores(sql, env, workspaceId) {
  let left = 0;
  for (const { bot } of storesOf(sql)) {
    await emptyStore(sql, env, workspaceId, bot).catch(() => (left += 1));
  }
  return left;
}
