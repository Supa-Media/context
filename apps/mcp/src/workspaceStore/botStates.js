/**
 * How each bot Context runs is doing, as its runner says it (SUPA-292; `infra/bot-runner/src/botState.js`): at work or
 * not, what is wrong, the model it is on, and the threads it is on now. Agent Mail reads it with the names it already
 * asks for (`mailRows/reader.js`) and hears of a change on its socket (`mailRows/live.js`), so nothing asks twice.
 *
 * One row a bot, written over each time and never a note. Each part says when it ends, so a runner that went quiet
 * leaves nothing standing. A row is taken only for a bot that has a card here, says Context runs it, and is that
 * owner's: the runner names all three, and none is believed without the card.
 *
 * What a reader gets is decided when it is read (`signOf`): whoever may see the card gets the word and the model; only
 * the bot's own person gets why; and a thread it is on goes only to someone who may read that thread's note, with
 * nothing said of the ones left out.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import botSigns from "../../../../packages/shared/src/botSign.cjs";
import { lostOn, serveTexBots } from "./texGiven.js";

const { cardMailName, cardOwner } = botFolders;
const { runsOnCloudflare } = botRunner;
const { botSign, readHealth, readWork } = botSigns;

export const BOT_STATE_OP = "ws.bots.signal";
/** The calls about a bot on Tex's system, beside the ones about how a bot is doing (`serve.js`). */
export { serveTexBots };
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_bot_states (bot TEXT PRIMARY KEY, health TEXT, work TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL)";
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;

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
  const lastCheck = (bot) => store.areaRoutines?.inbox?.lastCheck?.(bot) ?? null;

  return {
    listen: (listener) => void listeners.add(listener),

    /** What a runner sent: `health`, `work` or both, the part left out standing as it was. False: no such bot of theirs. */
    put({ bot, owner, health, work } = {}) {
      const card = typeof bot === "string" ? (store.areaRoutines?.bots?.cardOfMail?.(bot) ?? null) : null;
      if (card === null || !runsOnCloudflare(card.props) || plain(owner) === "" || plain(owner) !== plain(cardOwner(card))) return false;
      const name = cardMailName(card);
      const held = rowOf(name);
      const said = health === undefined ? (held?.health ?? null) : JSON.stringify(readHealth(health));
      const doing = work === undefined ? (held?.work ?? "[]") : JSON.stringify((readWork(work) ?? []).flatMap(({ note, thread, ...rest }) => {
        const noteId = NOTE_KEY.exec(rows.byPath(note)?.storageKey ?? "")?.[1];
        return noteId === undefined ? [] : [{ noteId, thread: `${noteId}:${thread}`, ...rest }];
      }));
      sql.exec("INSERT INTO ws_bot_states (bot, health, work, at) VALUES (?, ?, ?, ?) ON CONFLICT (bot) DO UPDATE SET health = excluded.health, work = excluded.work, at = excluded.at", name, said, doing, now());
      tell({ bot: name });
      return true;
    },

    /** A bot's card was saved: its pause, limit or model may be another now. */
    cardSaved: (path) => tell({ path }),

    /** Something else said of the bot changed (`texGiven.js`): its sign is looked at again. */
    changed: (path) => tell({ path }),

    /** The sign of the bot `card` is for one person, judged by `judge`; null where they may not see the card. */
    signOf(card, { judge, handles }) {
      if (!judge.sees({ path: card.path })) return null;
      const bot = cardMailName(card);
      const at = now();
      const held = rowOf(bot);
      const owner = plain(cardOwner(card));
      const mine = owner !== "" && handles.some((handle) => plain(handle) === owner);
      const said = botSign({ props: card.props, health: readHealth(JSON.parse(held?.health ?? "null")), checkedAt: lastCheck(bot), mine, now: at });
      // A run on Tex's system that a restart ended part way, which nothing will finish by itself.
      const lost = said.word === undefined ? lostOn(store, card, at) : null;
      const sign = lost === null ? said : { ...said, word: "stopped", ...(mine ? { why: { kind: "stopped", since: lost.since } } : {}), until: lost.until };
      if (!runsOnCloudflare(card.props)) return sign;
      const work = JSON.parse(held?.work ?? "[]").filter((each) => {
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
