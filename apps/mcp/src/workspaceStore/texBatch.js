/**
 * The messages that wait together for a bot on Tex's system (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`),
 * as the box waits for a burst of mail (`infra/bot-runner/src/runner.js` `deliver`): the first opens a wait of the
 * card's `batch_minutes`, the rest join it, and the object's alarm hands them over as one message. The bot reads the
 * rest in its own mail.
 *
 * **Who waits.** Nothing urgent: a person's line, an interrupt, a comment tag and a due routine go at once and take the
 * waiting ones along (`waitOf`). Nothing for a bot with a turn going, which Tex says (`botRunner/texBots.js`), and
 * nothing for a bot whose person has the flag off, because the first of a wait is offered to Tex before it waits.
 *
 * **Kept until Tex has it.** A row goes only once its hand-over was taken, or went the way it went before. One not
 * taken is tried again, later each time. A restart loses nothing.
 *
 * **A day's limit** (`texLimits.js`) holds what waits until the day ends or its person raises it. A person's urgent line
 * is still offered, and takes the rest along if it is let past.
 *
 * **Its computer is away.** A bot held to its person's computers (`only_my_computers`) waits for one the same way: its
 * messages go as one turn when a computer that would take it connects, is ready or has room (`computerMoved`), and are
 * offered every 15 minutes besides. The first offer finds the computer away before anything starts, so none is lost.
 *
 * A bot is its card's note id, so a rename keeps its wait and the next bot with its name inherits nothing. A row says
 * what a message is and where: never its words.
 */

import { threadDue, notifyThreads, privateNotifier } from "./threadNotifications.js";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { itemOf, waitOf } from "../botRunner/deliver.js";
import { cardOnTex, onlyComputerOf } from "../botRunner/onTex.js";
import { dayEnds } from "./botSpend.js";
import { handleReader } from "./commentReach.js";
import { machinesForBot } from "./machines.js";
import { botCommentItems } from "./serveComments.js";

const { cardMailName, cardOwner } = botFolders;

const MINUTE = 60 * 1000;
/** The most kept for one bot, as the runner's queue: the oldest goes first, and stays in the bot's own mail. */
export const MAX_WAITING = 50;
/** One not taken is tried after a minute, then two, and never more than this apart. */
export const MAX_RETRY_MS = 15 * MINUTE;
/** The most waits ended in one alarm run; the next run has the rest. */
const MAX_ENDED = 10;

const SCHEMA = [
  // `on_tex`: Tex took this bot's last message, so it, and not the box, says whether the bot is free (`workWake.js`).
  "CREATE TABLE IF NOT EXISTS ws_tex_batches (bot_id TEXT PRIMARY KEY, due INTEGER, tries INTEGER NOT NULL DEFAULT 0, on_tex INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS ws_tex_batches_due ON ws_tex_batches (due)",
  // `listed`: the bot's own list had it when it began to wait, so its going from there means it was answered.
  "CREATE TABLE IF NOT EXISTS ws_tex_waiting (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT NOT NULL, item TEXT NOT NULL, listed INTEGER NOT NULL DEFAULT 0)",
  // Whose computer a bot's wait is for: kept, because an object sleeps while its computers are away.
  "CREATE TABLE IF NOT EXISTS ws_tex_away (bot_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_tex_waiting_bot ON ws_tex_waiting (bot_id, id)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const word = (value) => (typeof value === "string" && value !== "" ? value : null);

/** Where an ask is: its note and thread, the same for a message and for its row in the bot's list. */
export const placeOf = (item) => `${item?.note ?? ""}\n${item?.thread ?? ""}`;

/** A kept item as a message again: mail says no kind. */
const messageFrom = ({ type, mailOriginId, mailProof, ...item }, bot) => {
  const message = { ...item, ...(type === "mail" ? {} : { type }), bot };
  if (mailProof) Object.defineProperty(message, "mailProof", { value: mailProof });
  return mailOriginId ? Object.defineProperty(message, "mailOriginId", { value: mailOriginId }) : message;
};

/**
 * `open(bot, card)` is what the bot's own list shows, as `placeOf` names each, or null when it can't be read;
 * `tell(message)` is the object's one bot call; `computerFree(want)` whether a computer here would take a bot now
 * (`machines.js` `machinesForBot`).
 *
 * @param {{sql: any, rows: any, areaRoutines?: any}} store the workspace object's store
 */
export function texBatch(store, { tell, open = () => null, computerFree = () => false, enabled = () => true, arm = () => {}, now = Date.now }) {
  const { sql, rows } = store;
  for (const statement of SCHEMA) sql.exec(statement);
  /** Bots whose waiting messages are being handed over right now: nothing else takes them along. */
  const underway = new Set();
  const back = (botId) => sql.exec("DELETE FROM ws_tex_away WHERE bot_id = ?", botId);
  const idOf = (card) => word(rows.byPath(card?.path)?.noteId);
  const rowOf = (botId) => all(sql.exec("SELECT due, tries, on_tex FROM ws_tex_batches WHERE bot_id = ?", botId))[0] ?? null;
  const cardAt = (botId) => {
    const path = word(rows.byNoteId(botId)?.path);
    return path === null ? null : ((store.areaRoutines?.bots?.cards?.() ?? []).find((card) => card.path === path) ?? null);
  };
  const itemsOf = (botId) => all(sql.exec("SELECT id, item, listed FROM ws_tex_waiting WHERE bot_id = ? ORDER BY id", botId)).map((row) => ({ id: Number(row.id), item: JSON.parse(row.item), listed: Number(row.listed) === 1 }));

  function keep(botId, message, card) {
    const kept = itemOf(message, { keepOrigin: true });
    const item = JSON.stringify(kept);
    const listed = open(cardMailName(card), card)?.includes(placeOf(kept)) === true;
    // The legacy identity is the item without delivery metadata. The batch
    // holds at most MAX_WAITING rows and may contain pre-upgrade items.
    const identity = JSON.stringify(itemOf(message));
    if (!itemsOf(botId).some(row => JSON.stringify(itemOf(row.item)) === identity)) {
      sql.exec("INSERT INTO ws_tex_waiting (bot_id, item, listed) VALUES (?, ?, ?)", botId, item, listed ? 1 : 0);
      sql.exec("DELETE FROM ws_tex_waiting WHERE bot_id = ? AND id NOT IN (SELECT id FROM ws_tex_waiting WHERE bot_id = ? ORDER BY id DESC LIMIT ?)", botId, botId, MAX_WAITING);
    }
  }

  /** The wait for `botId` ends at `due`, or there is none. */
  function setDue(botId, due, tries = 0) {
    sql.exec("INSERT INTO ws_tex_batches (bot_id, due, tries) VALUES (?, ?, ?) ON CONFLICT (bot_id) DO UPDATE SET due = excluded.due, tries = excluded.tries", botId, due, tries);
    if (due !== null) arm();
  }

  function clear(botId, upTo) {
    sql.exec("DELETE FROM ws_tex_waiting WHERE bot_id = ? AND id <= ?", botId, upTo);
    // One that came while the others went has a turn to join now.
    setDue(botId, itemsOf(botId).length === 0 ? null : now());
  }

  return {
    /** Joins the wait this bot has open; false when it has none. */
    joined(card, message) {
      const botId = idOf(card);
      if (botId === null || (rowOf(botId)?.due ?? null) === null) return false;
      keep(botId, message, card);
      return true;
    },

    /** Tex would take it now, and nothing is going: it waits. False when it can't be kept. */
    opened(card, message) {
      const botId = idOf(card);
      if (botId === null) return false;
      const due = now() + waitOf(message, card) * MINUTE;
      const held = rowOf(botId)?.due ?? null;
      setDue(botId, held === null ? due : Math.min(Number(held), due));
      keep(botId, message, card);
      return true;
    },

    /**
     * The day's limit is reached: `messages`, and what `taking` was handed over with them, wait until `until`, and never
     * past the day's end. False when they can't be kept. `computerFor` is the bot's person when it is their computer that
     * is waited for, so the wait can end sooner.
     */
    heldUntil(card, messages, taking, until, computerFor) {
      const botId = idOf(card);
      if (botId === null) return false;
      if (taking !== null && taking.upTo > 0) underway.delete(botId);
      for (const message of messages) keep(botId, message, card);
      const ends = dayEnds(now());
      setDue(botId, Number.isSafeInteger(until) && until > now() ? Math.min(until, ends) : ends);
      if (word(computerFor) === null) back(botId);
      else sql.exec("INSERT INTO ws_tex_away (bot_id, owner_id) VALUES (?, ?) ON CONFLICT (bot_id) DO UPDATE SET owner_id = excluded.owner_id", botId, computerFor);
      return true;
    },

    /** A computer here connected, reported or ended a run: whoever waited for it, and could start there now, goes. */
    computerMoved() {
      // full-scan-ok: one row for each bot waiting for a computer
      for (const { bot_id: botId, owner_id: ownerId } of all(sql.exec("SELECT bot_id, owner_id FROM ws_tex_away"))) {
        const card = cardAt(botId);
        const want = card === null ? null : onlyComputerOf(card);
        if (want !== null && !computerFree({ bot: { ownerId, name: cardMailName(card) }, ...want })) continue;
        back(botId);
        if ((rowOf(botId)?.due ?? null) !== null) setDue(botId, now());
      }
    },

    /** A raise: what was held goes now. */
    release(card) {
      const botId = idOf(card);
      if (botId !== null && (rowOf(botId)?.due ?? null) !== null) setDue(botId, now());
    },

    /** What waits for this bot, to go along with a message: `{upTo, messages}`. */
    waiting(card) {
      const botId = idOf(card);
      const kept = botId === null || underway.has(botId) ? [] : itemsOf(botId);
      if (kept.length > 0) underway.add(botId);
      return { botId, upTo: kept.at(-1)?.id ?? 0, messages: kept.map(({ item }) => messageFrom(item, cardMailName(card))) };
    },

    /** The hand-over `taking` went with is over. `gone`: every message in it has somebody to answer it. */
    settled({ botId, upTo }, gone) {
      if (botId === null || upTo === 0) return;
      underway.delete(botId);
      if (gone) return clear(botId, upTo);
      const tries = Number(rowOf(botId)?.tries ?? 0) + 1;
      setDue(botId, now() + Math.min(MAX_RETRY_MS, MINUTE * 2 ** Math.min(tries - 1, 10)), tries);
    },

    /** Who answered this bot's last message: Tex, or the way it went before. */
    answered(card, onTex) {
      const botId = idOf(card);
      if (botId === null || Number(rowOf(botId)?.on_tex ?? 0) === (onTex ? 1 : 0)) return;
      sql.exec("INSERT INTO ws_tex_batches (bot_id, on_tex) VALUES (?, ?) ON CONFLICT (bot_id) DO UPDATE SET on_tex = excluded.on_tex", botId, onTex ? 1 : 0);
    },

    /** Whether Tex runs this bot: its card says so, and Tex took its last message. */
    onTex(card) {
      const botId = card && cardOnTex(card) ? idOf(card) : null;
      return botId !== null && Number(rowOf(botId)?.on_tex ?? 0) === 1;
    },

    threadChanged: arm,

    /** Bots is on again (`botsSwitch.js`): what was waiting goes now. */
    resume() {
      sql.exec("UPDATE ws_tex_batches SET due = ?, tries = 0 WHERE due IS NOT NULL", now());
      arm();
    },

    /** When the next wait ends, or null. */
    wake() {
      if (!enabled()) return null;
      const next = all(sql.exec("SELECT MIN(due) AS at FROM ws_tex_batches WHERE due IS NOT NULL"))[0]?.at;
      const privateAt = threadDue(sql);
      return Number.isSafeInteger(next) ? Math.min(next, privateAt ?? Infinity) : privateAt;
    },

    /** Hands over the waits that have ended, several bots at once: `[{bot, did, waited}]`. */
    async run(at = now()) {
      if (!enabled()) return [];
      const ended = all(sql.exec("SELECT bot_id FROM ws_tex_batches WHERE due <= ? ORDER BY due LIMIT ?", at, MAX_ENDED));
      const [seen] = await Promise.all([Promise.all(ended.map(({ bot_id: botId }) => end(botId))), notifyThreads(store, at)]);
      if (seen.length > 0) console.log(JSON.stringify({ event: "tex_batch", seen }));
      return seen;
    },
  };

  async function end(botId) {
    const card = cardAt(botId);
    const kept = itemsOf(botId);
    const last = kept.at(-1)?.id ?? 0;
    const bot = card === null ? null : cardMailName(card);
    const say = (did) => ({ bot, did, waited: kept.length });
    // An urgent message has these with it already, and its end says what becomes of them.
    if (underway.has(botId)) {
      setDue(botId, now() + MINUTE);
      return say("going");
    }
    // Nobody is left to tell.
    if (card === null || kept.length === 0) {
      clear(botId, last);
      return say("dropped");
    }
    // Every one was answered while it waited: each was in the bot's list, and none is now.
    const left = kept.every(({ listed }) => listed) ? open(bot, card) : null;
    if (left !== null && !kept.some(({ item }) => left.includes(placeOf(item)))) {
      clear(botId, last);
      return say("answered");
    }
    // Moved back while they waited: each goes the way it went before, once.
    if (!cardOnTex(card)) {
      clear(botId, last);
      for (const { item } of kept) await tell(messageFrom(item, bot));
      return say("moved");
    }
    const answer = await tell({ bot, batch: true });
    if (answer?.ok !== true && !(Number(rowOf(botId)?.due ?? Infinity) > now())) setDue(botId, now() + MINUTE);
    return say(answer?.ok === true ? "told" : "later");
  }
}

/** The workspace object's own wiring (`workspaceStore.js`): what is open is the bot's own list, at its person's clearance. */
export function texBatchHere(store, { tell, arm, runnerCards, getGate }) {
  store.notifyThread = privateNotifier({ rows: store.rows, runnerCards, getGate });
  const open = (bot, card) => {
    try {
      const reader = handleReader(store, store.commentPings, cardOwner(card), Date.now());
      // Where its person's reach can't be decided the list reads as empty, which says nothing about what is open.
      if (reader(card.path) === null) return null;
      const sees = (path) => reader(path) === true;
      return [...store.areaRoutines.inbox.list(bot, sees), ...botCommentItems(store, bot, sees)].map(placeOf);
    } catch {
      return null;
    }
  };
  const computerFree = ({ bot, ...want }) => store.machineSockets !== undefined && machinesForBot(store.machines, (id) => store.machineSockets.online(id), bot, want).length > 0;
  return texBatch(store, { tell, open, computerFree, enabled: () => store.botsSwitch?.isOn() !== false, arm });
}
