/**
 * Handover of open asks (agent mail v2, change 8; Seyi approved 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`
 * in the team's workspace): a bot that is offline past its checks, or replaced in the seat its asks were sent to, hands
 * its open asks to its same-owner backup or to the seat's new holder, with each ask's thread history kept where it was,
 * and the sender is told.
 *
 * The rules that matter, each with the test that fails if it is reversed (`test/botHandover.test.mjs`):
 *
 *   - **Never across principals.** A target must be a card of the same owner (`cardOwner`), as `backupOf` already
 *     refuses another person's bot. Otherwise the ask stays where it is.
 *   - **Paused bots never hand over, and are never handed to.** A card that says `paused: true` is skipped whatever its
 *     checks say (`botPresence.cjs`), and so is a paused target.
 *   - **Offline needs an online backup.** A bot offline past three of its cadences hands over only to a backup that is
 *     itself online; a replacement holder is not checked for presence, since it is the one the seat now names.
 *   - **Asks only.** Routines stay with their area and are never moved; comments and mail follow their bot.
 *
 * What it keeps: note paths, note keys, threads, names, times and the reason; never a message's words. The moved row
 * keeps its seat (`botInbox.js`), so a later replacement of the new holder hands it on again. A sender's notice is kept
 * in `ws_bot_handovers` until it is told: the bot's own check reads it (`noticesFor`), and the gateway marks it
 * (`told`) once it has built an answer that shows it (SUPA-380). Kept for 14 days, at most 500.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botPresence from "../../../../packages/shared/src/botPresence.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { TO_GROUP, queueObligation } from "./botInbox.js";
import { obligationLog } from "./obligationLog.js";
import { botOfArea } from "./botMail.js";

const { cardOwner, cardMailName } = botFolders;
const { isPaused, presenceOf, backupOf } = botPresence;
const { mailJoinName } = areaBots;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bot_handovers (id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, from_bot TEXT NOT NULL, to_bot TEXT NOT NULL, note TEXT NOT NULL, note_key TEXT NOT NULL, thread TEXT, why TEXT NOT NULL, at INTEGER NOT NULL, told_at INTEGER)",
];
/** A notice nobody came to read is dropped after this long, and at most this many are kept. */
const HANDOVER_KEPT_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_HANDOVERS = 500;
/** The sweep runs at most this often, however many bots check in. */
const SWEEP_EVERY_MS = 60 * 1000;
/** Notices a check is handed at most. */
const NOTICES_AT_ONCE = 20;
/** The asks that move: routines stay with their area. */
const MOVES = "('mail', 'comment', 'doc')";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `{sweep, noticesFor, told}` over the object's SQL. `inbox` is `botInbox.js`'s queue, `bots` the cards the object reads
 * (`cards`, `cardOfMail`, `mailOf`), `facts` the object's props reader, `tell` wakes a bot the ask moved to.
 *
 * @param {any} sql
 * Why: an ask sent to a bot that is gone must not wait for it forever, nor move to someone else's bot (agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`).
 *
 * @param {{inbox: any, bots: {cards: () => any[], cardOfMail: (mail: string) => any, mailOf: (holder: string) => string}, facts: any, tell?: (message: object) => void, now?: () => number}} deps
 */
export function botHandover(sql, { inbox, bots, facts, tell = () => {}, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  let sweptAt = null;

  /** The mail name of the bot the seat's `about.md` names now, or null (no note, sealed, or a person with no delegate). */
  function holderNow(seat) {
    const about = `${seat}/about.md`;
    const found = facts.props({ paths: [about] }, () => true).props?.find((each) => each.path === about) ?? null;
    if (found === null || found.sealed) return null;
    const holder = botOfArea(found.props, bots);
    return holder === null ? null : bots.mailOf(holder);
  }

  /** Whether `bot` is offline now: three of its cadences without a check (`botPresence.cjs`). */
  function offlineAt(card, bot, at) {
    return presenceOf({ props: card.props, checkedAt: inbox.lastCheck(bot), now: at }).state === "offline";
  }

  /**
   * Whether `target` may take the ask: a card of the same owner, not paused, and, for an offline hand-over, online
   * itself. Never across principals (the doc's privacy rule).
   */
  function targetOk(target, { bot, owner, why, at }) {
    if (target === bot) return false;
    const card = bots.cardOfMail(target);
    if (card === null || card === undefined) return false;
    if (cardOwner(card) !== owner) return false;
    if (isPaused(card.props)) return false;
    if (why === "offline" && presenceOf({ props: card.props, checkedAt: inbox.lastCheck(target), now: at }).state !== "online") return false;
    return true;
  }

  /** The ask's new bot and why, or null: a seat now held by another bot, else the same-owner backup of an offline bot. */
  function destinationOf(row, { bot, card, at }) {
    const replacedBy = typeof row.seat === "string" && row.seat !== "" ? holderNow(row.seat) : null;
    if (replacedBy !== null && replacedBy !== bot) return { target: replacedBy, why: "replaced" };
    if (!offlineAt(card, bot, at)) return null;
    const backup = backupOf(bots.cards(), card);
    return backup?.card ? { target: cardMailName(backup.card), why: "offline" } : null;
  }

  /**
   * Moves one ask to `target`. An ask the target already holds for the same note and thread leaves the source with no
   * duplicate; otherwise the row changes hands and keeps its history, and the target is woken (`tell`) once for it.
   * Returns "moved", "merged" or null.
   */
  function move(row, { bot, target, why, at }) {
    const exists = all(sql.exec("SELECT rowid AS id FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ?", target, row.note_key, row.thread_key)).length > 0;
    if (exists) sql.exec("DELETE FROM ws_bot_asks WHERE rowid = ?", row.id);
    else sql.exec("UPDATE ws_bot_asks SET bot = ?, handed_from = ?, handed_at = ?, handed_why = ?, read_at = NULL WHERE rowid = ?", target, bot, at, why, row.id);
    // The obligation log (SUPA-255): the ask is reassigned from `bot` to `target`, which owes it from now on.
    const owed = queueObligation(row);
    if (owed !== null) obligationLog(sql).reassigned({ id: owed.id, toId: queueObligation({ ...row, bot: target })?.id ?? owed.id, toBot: target, toPosition: null, at, by: "handover", outcome: "handed_over" });
    const mailKind = row.kind === "routine" ? "routine" : Number(row.ask ?? 0) === 1 ? "ask" : "note";
    const addressed = row.kind === "mail" ? (row.addressed === "one" ? "one" : "everyone") : null;
    inbox.events.record({ bot, event: "closed", noteKey: row.note_key, note: row.note, mailKind, by: "handover", where: target, at });
    inbox.events.record({ bot: target, event: "asked", noteKey: row.note_key, note: row.note, mailKind, addressed, from: row.sender ?? null, at });
    // The sender hears where its ask went, unless it is the bot or the target itself.
    const sender = typeof row.sender === "string" && row.sender !== "" ? mailJoinName(row.sender) : "";
    if (sender !== "" && sender !== bot && sender !== target) {
      sql.exec(
        "INSERT INTO ws_bot_handovers (sender, from_bot, to_bot, note, note_key, thread, why, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        sender,
        bot,
        target,
        row.note,
        row.note_key,
        row.thread ?? null,
        why,
        at,
      );
    }
    return exists ? "merged" : "moved";
  }

  return {
    /**
     * Hands over every open ask whose bot is offline past its checks, or whose seat has a new holder, to a same-owner
     * bot that can take it. Runs at most once a minute. `{handed}`: the asks that left their bot (moved or merged).
     * Why: a check-in is the only moment the object runs, so the sweep rides on it (agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`).
     */
    sweep(at = now()) {
      if (sweptAt !== null && at - sweptAt < SWEEP_EVERY_MS) return { handed: 0 };
      sweptAt = at;
      let handed = 0;
      const woken = new Set();
      for (const { bot } of all(sql.exec("SELECT DISTINCT bot FROM ws_bot_asks"))) {
        const card = bots.cardOfMail(bot);
        // A bot with no card, a paused bot, and a card of nobody's owner never hand over.
        if (card === null || card === undefined || isPaused(card.props)) continue;
        const owner = cardOwner(card);
        if (owner === "") continue;
        const rows = all(sql.exec(`SELECT rowid AS id, * FROM ws_bot_asks WHERE bot = ? AND kind IN ${MOVES} ORDER BY at`, bot));
        for (const row of rows) {
          // A message to a group reaches the bots in it, and no other.
          if (row.addressed === TO_GROUP) continue;
          const destination = destinationOf(row, { bot, card, at });
          if (destination === null) continue;
          const context = { bot, owner, why: destination.why, at };
          if (!targetOk(destination.target, context)) continue;
          const outcome = move(row, { bot, target: destination.target, why: destination.why, at });
          handed += 1;
          if (outcome !== "moved") continue;
          const key = `${destination.target}\n${row.note}\n${row.thread ?? ""}`;
          if (woken.has(key)) continue;
          woken.add(key);
          tell({ bot: destination.target, area: row.area, note: row.note, from: row.sender, ...(row.thread ? { thread: row.thread } : {}) });
        }
      }
      sql.exec("DELETE FROM ws_bot_handovers WHERE at < ?", at - HANDOVER_KEPT_MS);
      sql.exec("DELETE FROM ws_bot_handovers WHERE id NOT IN (SELECT id FROM ws_bot_handovers ORDER BY id DESC LIMIT ?)", MAX_HANDOVERS);
      return { handed };
    },

    /**
     * The handovers `sender` has not been told yet, for the notes `sees` lets it read, oldest first, at most 20:
     * `[{note, thread, from, to, why, at}]`. With `keep` they stay untold and carry their `id`, for `told` once an
     * answer shows them; without it (flag `mcp.handover-told-after` off) they are marked told when handed here. Why: a sender learns where its ask went,
     * once, and never from a note it may not read (agent mail v2 change 8, approved by Seyi 2026-12-05 7:10 PM ET, `projects/agent-mail-v2/doc.md`).
     * `again`: the rows an earlier try of this same check-in told, whose answer was lost (`checkTries.js`); `onTold`
     * hears the rows told now.
     */
    noticesFor(sender, sees = () => true, { again = [], onTold = (_ids) => {}, keep = false } = {}) {
      const name = mailJoinName(sender);
      if (name === "") return [];
      const retold = again.length === 0 ? [] : all(sql.exec("SELECT * FROM ws_bot_handovers WHERE id IN (SELECT value FROM json_each(?)) AND sender = ? AND told_at IS NOT NULL ORDER BY at, id", JSON.stringify(again), name));
      const shown = [...retold, ...all(sql.exec("SELECT * FROM ws_bot_handovers WHERE sender = ? AND told_at IS NULL ORDER BY at, id", name))]
        .filter((row) => sees(row.note))
        .slice(0, NOTICES_AT_ONCE);
      if (!keep) {
        onTold(shown.map((row) => row.id));
        for (const row of shown) sql.exec("UPDATE ws_bot_handovers SET told_at = ? WHERE id = ?", now(), row.id);
      }
      return shown.map((row) => ({ ...(keep ? { id: Number(row.id) } : {}), note: row.note, thread: row.thread ?? null, from: row.from_bot, to: row.to_bot, why: row.why, at: Number(row.at) }));
    },

    /** Marks `sender`'s own notices told, by the ids `noticesFor` gave. Another sender's ids mark nothing. */
    told(sender, ids) {
      const name = mailJoinName(sender);
      const rows = Array.isArray(ids) ? ids.filter((id) => Number.isSafeInteger(id)).slice(0, NOTICES_AT_ONCE) : [];
      if (name === "" || rows.length === 0) return;
      sql.exec("UPDATE ws_bot_handovers SET told_at = ? WHERE sender = ? AND told_at IS NULL AND id IN (SELECT value FROM json_each(?))", now(), name, JSON.stringify(rows));
    },
  };
}
