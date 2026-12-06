/**
 * Wake push for webhook bots (agent mail v2, change 9, the webhook half; approved by Seyi 2026-12-05 7:10 PM ET in
 * @supa `projects/agent-mail-v2/doc.md`): an ask that has waited unread past its first call wakes its bot once more.
 *
 * Today each ask is told to its bot once, as it lands (`botMail.js`, `areaRoutines.js`, `commentTags.js`): one webhook
 * call, which a bot can miss (its run was busy, the call failed or timed out, its hourly allowance was spent). The
 * bot's 5-minute check and that call both stay as they are. This adds the wake: on the object's alarm, never on a
 * save or a send, every bot with an ask that arrived in the last hour and is still unread `WAKE_AFTER_MS` later gets
 * one `wake` call, which names no note, only the bot, and tells it to run its own check. One wake covers every ask
 * waiting for it then, and the same asks never wake it twice: a later ask starts a new wake.
 *
 * Unread is the bot's own read (`botInbox.js` `read_at`): opening the note clears it. Only what is owed an answer
 * wakes (`isOwedAsk`). A bot with no webhook is nobody to call: the control plane does nothing for it.
 *
 * What it keeps: per bot, the newest arrival it woke for and when. Never a note, a path or a message.
 */

/** How long an ask waits unread after its first call before its bot is woken again. */
export const WAKE_AFTER_MS = 5 * 60 * 1000;
/** Only an ask that arrived this recently wakes: an old backlog is the check's to show, not a burst of calls. */
export const WAKE_WINDOW_MS = 60 * 60 * 1000;
/** Bots woken in one alarm run, at most; the rest are woken on the next. */
export const MAX_WAKES_PER_RUN = 20;
/** The alarm is armed for a wake at most this often from new mail (an earlier wake is never pushed back). */
const ARM_GAP_MS = 60 * 1000;

const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_bot_wakes (bot TEXT PRIMARY KEY, newest INTEGER NOT NULL, at INTEGER NOT NULL)"];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `{wake, run, told}` over the object's SQL. `inbox.unread(since)` lists `[{bot, at}]`, each owed ask that arrived at
 * or after `since` and is unread by its bot (`botInbox.js`). `tell({type: "wake", bot})` makes the call; `arm()`
 * re-arms the object's one alarm.
 *
 * @param {any} sql
 * @param {{inbox: {unread: (since: number) => {bot: string, at: number}[]} | null, tell: (message: {type: "wake", bot: string}) => unknown, arm?: () => void, now?: () => number}} deps
 */
export function botWake(sql, { inbox, tell, arm = () => {}, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  let armedUntil = 0;

  /** Per bot, the asks it has not been woken for: `Map<bot, {first, newest}>` of their arrival times. */
  function owed(at) {
    if (inbox === null || typeof inbox?.unread !== "function") return new Map();
    const woken = new Map(all(sql.exec("SELECT bot, newest, at FROM ws_bot_wakes")).map((row) => [row.bot, { newest: Number(row.newest), at: Number(row.at) }]));
    const out = new Map();
    for (const { bot, at: arrived } of inbox.unread(at - WAKE_WINDOW_MS)) {
      if (!Number.isFinite(arrived) || arrived <= (woken.get(bot)?.newest ?? -Infinity)) continue;
      const was = out.get(bot);
      out.set(bot, { first: Math.min(was?.first ?? arrived, arrived), newest: Math.max(was?.newest ?? arrived, arrived), lastWake: woken.get(bot)?.at ?? null });
    }
    return out;
  }

  /** When `bot`'s next wake is due: `WAKE_AFTER_MS` after its first unwoken ask, and never sooner after its last wake. */
  const dueAt = ({ first, lastWake }) => Math.max(first + WAKE_AFTER_MS, lastWake === null ? -Infinity : lastWake + WAKE_AFTER_MS);

  return {
    /** When the alarm should next run for a wake, or null when no ask waits unwoken. */
    wake(at = now()) {
      let next = null;
      for (const each of owed(at).values()) {
        const due = dueAt(each);
        if (next === null || due < next) next = due;
      }
      return next;
    },
    /** Each bot whose wake is due now is called once; `[{bot}]`, the bots called. */
    run(at = now()) {
      const woke = [];
      for (const [bot, each] of owed(at)) {
        if (woke.length >= MAX_WAKES_PER_RUN) break;
        if (dueAt(each) > at) continue;
        sql.exec("INSERT INTO ws_bot_wakes (bot, newest, at) VALUES (?, ?, ?) ON CONFLICT(bot) DO UPDATE SET newest = excluded.newest, at = excluded.at", bot, each.newest, at);
        try {
          tell({ type: "wake", bot });
        } catch {
          // A wake never fails the alarm; the bot's check still lists what waits.
        }
        woke.push({ bot });
      }
      // Woken bots that no longer have anything waiting are forgotten once their last wake leaves the window.
      sql.exec("DELETE FROM ws_bot_wakes WHERE at < ?", at - WAKE_WINDOW_MS);
      return woke;
    },
    /**
     * An ask was just told to a bot: the alarm is armed so its wake comes due, at most once a minute from mail (the
     * alarm re-arms itself from `wake` after each run). Costs nothing in SQL.
     */
    told(at = now()) {
      if (at < armedUntil) return;
      armedUntil = at + ARM_GAP_MS;
      try {
        arm();
      } catch {
        // The next alarm or write arms it.
      }
    },
  };
}
