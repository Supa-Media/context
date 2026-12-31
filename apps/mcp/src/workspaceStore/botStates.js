/**
 * How each bot Context runs is doing, as its runner says it (SUPA-292; `infra/bot-runner/src/botState.js`): at work or
 * not, what is wrong, the model it is on, and the threads it is on now. Agent Mail reads it with the names it already
 * asks for (`mailRows/reader.js`) and hears of a change on its socket (`mailRows/live.js`), so nothing asks twice.
 *
 * One row a bot, written over each time and never a note. Each part says when it ends, so a runner that went quiet
 * leaves nothing standing. A row is taken only for a bot that has a card here, says Context runs it, and is that
 * owner's: the runner names all three, and none is believed without the card.
 *
 * A bot on a computer has no runner Worker to say this. Its queue is in this same object (`botRunner/machineRun.js`), and
 * says when a run starts, goes on and ends (`atComputer`), into the same row, so a read costs what it did.
 *
 * A bot on Tex's system is handed its messages through this object too, and what becomes of each turn is kept in rows of
 * its own (`texSigns.js`), read here beside the row above.
 *
 * What a reader gets is decided when it is read (`signOf`): whoever may see the card gets the word and the model; only
 * the bot's own person gets why; and a thread it is on goes only to someone who may read that thread's note, with
 * nothing said of the ones left out.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import botSigns from "../../../../packages/shared/src/botSign.cjs";
import turnModel from "../../../../packages/shared/src/turnModel.cjs";
import { backupCardOf } from "../botRunner/onTex.js";
import { lostOn, serveTexBots } from "./texGiven.js";
import { noteIdAt, signsOf } from "./texSigns.js";

const { cardMailName, cardOwner } = botFolders;
const { runsOnCloudflare, runsOnComputer } = botRunner;
const { botSign, readHealth, readWork } = botSigns;
const { texPlaceOf } = turnModel;

export const BOT_STATE_OP = "ws.bots.signal";
/** How long one word about a run on a computer stands, and an unanswered thread is said to have stopped: as the cloud runner's do. */
export const AT_COMPUTER_KEPT_MS = 12 * 60_000;
export const STOPPED_KEPT_MS = 24 * 60 * 60_000;
/** The calls about a bot on Tex's system, beside the ones about how a bot is doing (`serve.js`). */
export { serveTexBots };
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bot_states (bot TEXT PRIMARY KEY, health TEXT, work TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL)";
const MAX_WORK = 20;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const plain = (handle) => String(handle ?? "").trim().replace(/^@/, "").toLowerCase();

/** @param {any} store the workspace object's store; its cards and check-ins are `store.areaRoutines`'s */
export function botStates(store, { now = Date.now } = {}) {
  const { sql, rows } = store;
  sql.exec(SCHEMA);
  const listeners = new Set();
  const tell = (what) => {
    for (const listener of listeners) listener(what);
  };
  const rowOf = (bot) => all(sql.exec("SELECT health, work FROM ws_bot_states WHERE bot = ?", bot))[0] ?? null;
  const write = (bot, health, work) => {
    sql.exec("INSERT INTO ws_bot_states (bot, health, work, at) VALUES (?, ?, ?, ?) ON CONFLICT (bot) DO UPDATE SET health = excluded.health, work = excluded.work, at = excluded.at", bot, health, work, now());
    tell({ bot });
  };
  /** Work as it is kept: by the note's id, so a moved note's sign goes with it. */
  const placed = (work) => work.flatMap(({ note, thread, ...rest }) => {
    const noteId = noteIdAt(rows, note);
    return noteId === null ? [] : [{ noteId, thread: `${noteId}:${thread}`, ...rest }];
  });
  const lastCheck = (bot) => store.areaRoutines?.inbox?.lastCheck?.(bot) ?? null;

  return {
    listen: (listener) => void listeners.add(listener),

    /** What a runner sent: `health`, `work` or both, the part left out standing as it was. False: no such bot of theirs. */
    put({ bot, owner, health, work } = {}) {
      const card = typeof bot === "string" ? (store.areaRoutines?.bots?.cardOfMail?.(bot) ?? null) : null;
      // A bot whose computer is away may be in the runner's box meanwhile (`botRunner/cloudBackup.js`), so its word is taken too.
      if (card === null || (!runsOnCloudflare(card.props) && backupCardOf(card) === null) || plain(owner) === "" || plain(owner) !== plain(cardOwner(card))) return false;
      const name = cardMailName(card);
      const held = rowOf(name);
      const said = health === undefined ? (held?.health ?? null) : JSON.stringify(readHealth(health));
      const doing = work === undefined ? (held?.work ?? "[]") : JSON.stringify(placed(readWork(work) ?? []));
      write(name, said, doing);
      return true;
    },

    /**
     * A bot's run on a computer: `since` when it started and the `on` threads it is for, or `since` null once it is
     * over, with the threads it left `stopped`. False for a bot whose card is not a computer's: another says how it is.
     */
    atComputer({ bot, since = null, on = [], stopped = [], waiting = [], waitingSince = null }) {
      const card = store.areaRoutines?.bots?.cardOfMail?.(bot) ?? null;
      if (card === null || !runsOnComputer(card.props)) return false;
      const name = cardMailName(card);
      const at = now();
      const work = placed(since === null
        ? [...stopped.map((each) => ({ ...each, how: "stopped", since: at, until: at + STOPPED_KEPT_MS })), ...waiting.map((each) => ({ ...each, how: "waiting", since: waitingSince ?? at, until: at + AT_COMPUTER_KEPT_MS }))]
        : on.map((each) => ({ ...each, how: "run", since, until: at + AT_COMPUTER_KEPT_MS })));
      // What earlier runs left stays until a run takes that thread up.
      const before = JSON.parse(rowOf(name)?.work ?? "[]").filter((each) => each.how === "stopped" && each.until > at && !work.some((one) => one.thread === each.thread));
      write(name, JSON.stringify(readHealth({ running: since === null ? null : { until: at + AT_COMPUTER_KEPT_MS } })), JSON.stringify([...work, ...before].slice(0, MAX_WORK)));
      return true;
    },

    /** A bot's card was saved: its pause, limit or model may be another now. */
    cardSaved: (path) => tell({ path }),

    /** A turn of the bot `mail` on Tex began, moved or ended (`texSigns.js`). */
    signMoved: (mail) => tell({ bot: mail }),

    /** Something else said of the bot changed (`texGiven.js`): its sign is looked at again. */
    changed: (path) => tell({ path }),

    /** The sign of the bot `card` is for one person, judged by `judge`; null where they may not see the card. */
    signOf(card, { judge, handles }) {
      if (!judge.sees({ path: card.path })) return null;
      const bot = cardMailName(card);
      const at = now();
      const held = rowOf(bot);
      const owner = plain(cardOwner(card));
      // Every member is told why, as its person is (Dev, 2026-12-27); a guest gets the word alone.
      const told = judge.member === true || (owner !== "" && handles.some((handle) => plain(handle) === owner));
      const tex = texPlaceOf(card.props) === null ? null : signsOf(store).of(bot);
      const health = readHealth(JSON.parse(held?.health ?? "null"));
      const said = botSign({ props: card.props, health: tex?.until ? { ...health, running: { model: null, backup: false, until: tex.until } } : health, checkedAt: lastCheck(bot), tellWhy: told, now: at });
      // A run on Tex's system that a restart ended part way, which nothing will finish by itself.
      const lost = !said.running && said.word === undefined ? lostOn(store, card, at) : null;
      const sign = lost === null ? said : { ...said, word: "stopped", ...(told ? { why: { kind: "stopped", since: lost.since } } : {}), until: lost.until };
      if (tex === null && !runsOnCloudflare(card.props) && !runsOnComputer(card.props)) return sign;
      const work = [...(tex?.work ?? []), ...JSON.parse(held?.work ?? "[]")].slice(0, MAX_WORK).filter((each) => {
        const row = each.until > at ? rows.byNoteId(each.noteId) : null;
        return row !== null && row !== undefined && judge.sees(row) === true;
      });
      return work.length === 0 ? sign : { ...sign, work: work.map(({ noteId: _, ...rest }) => rest) };
    },
  };
}

/** `ws.bots.signal`, called by the runner's gate alone (`botRunner/state.js`). `kept` false: no such bot of theirs. */
export function serveBotState(store, fields) {
  return { ok: true, kept: store.botStates?.put(fields) ?? false };
}
