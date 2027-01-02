/**
 * Wake push for webhook bots (agent mail v2, change 9, the webhook half; approved by Seyi 2026-12-05 7:10 PM ET in
 * @supa `projects/agent-mail-v2/doc.md`): an ask that has waited unread past its first call wakes its bot once more.
 *
 * Today each ask is told to its bot once, as it lands (`botMail.js`, `routineClock.js`, `commentTags.js`): one webhook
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
 *
 * What a wake says (GB-276, Seyi 2026-12-23: a generic wake was dropped by a relay's filter, and a person's direct mail
 * to its bot went unanswered): the most urgent waiting ask the bot reads at its own clearance (`reads`), a person's
 * line their session staged first (`urgent`), then the one waiting longest: its sender, note, thread, topic and words (`line`), and every waiting note and
 * sender it reads. With none it reads, only the bot, as before. `workspaceStore.js` passes every call through
 * `hookClearance.js` again before it leaves.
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

/** Senders and notes a wake lists, at most. */
const WAKE_LIST_MAX = 20;

/**
 * A wake's fields for the asks waiting for `bot`: the most urgent one it reads and the rest it reads, or `{}` when it
 * reads none. First a person's line their own session staged (`urgent(bot, ask)`, `mailUrgency.js` `personUrgency`),
 * then one signed with an `@handle`, then the one waiting longest. Only the first makes the wake `urgent`; a name on a
 * line ranks it but proves nothing. `reads(bot, path)` is true only when sure; `line(ask)` is `{text?, topic?}`.
 */
export function wakeAsk(bot, asks, { reads = () => false, line = () => ({}), urgent = () => false } = {}) {
  const readable = asks.filter((ask) => typeof ask.note === "string" && ask.note !== "" && reads(bot, ask.note) === true);
  if (readable.length === 0) return {};
  const staged = new Map(readable.map((ask) => [ask, urgent(bot, ask) === true]));
  const person = (ask) => (staged.get(ask) ? 0 : typeof ask.from === "string" && ask.from.startsWith("@") ? 1 : 2);
  const ranked = [...readable].sort((a, b) => person(a) - person(b) || a.at - b.at);
  const top = ranked[0];
  const words = top.from ? line(top) : {};
  const notes = [...new Set(ranked.map((ask) => ask.note))].slice(0, WAKE_LIST_MAX);
  const senders = [...new Set(ranked.map((ask) => ask.from).filter((from) => typeof from === "string" && from !== ""))].slice(0, WAKE_LIST_MAX);
  return {
    ...(typeof top.from === "string" && top.from !== "" ? { from: top.from } : {}),
    note: top.note,
    ...(typeof top.thread === "string" && top.thread !== "" ? { thread: top.thread } : {}),
    ...(typeof words?.topic === "string" && top.thread ? { topic: words.topic } : {}),
    ...(typeof words?.text === "string" ? { text: words.text } : {}),
    urgent: staged.get(top) === true,
    notes,
    ...(senders.length > 0 ? { senders } : {}),
  };
}

/**
 * `{wake, run, told}` over the object's SQL. `inbox.unread(since)` lists `[{bot, at, note?, from?, thread?}]`, each owed ask that arrived at
 * or after `since` and is unread by its bot (`botInbox.js`). `tell({type: "wake", bot})` makes the call; `arm()`
 * re-arms the object's one alarm.
 *
 * @param {any} sql
 * @param {{inbox: {unread: (since: number) => {bot: string, at: number, note?: string | null, from?: string | null, thread?: string | null}[]} | null, tell: (message: {type: "wake", bot: string}) => unknown, arm?: () => void, now?: () => number, reads?: (bot: string, path: string) => boolean, line?: (ask: any) => {text?: string, topic?: string}, urgent?: (bot: string, ask: any) => boolean}} deps
 */
export function botWake(sql, { inbox, tell, arm = () => {}, now = Date.now, reads = () => false, line = () => ({}), urgent = () => false, enabled = () => true }) {
  for (const statement of SCHEMA) sql.exec(statement);
  let armedUntil = 0;

  /** Per bot, the asks it has not been woken for: `Map<bot, {first, newest}>` of their arrival times. */
  function owed(at) {
    if (inbox === null || typeof inbox?.unread !== "function") return new Map();
    const woken = new Map(all(sql.exec("SELECT bot, newest, at FROM ws_bot_wakes")).map((row) => [row.bot, { newest: Number(row.newest), at: Number(row.at) }]));
    const out = new Map();
    for (const ask of inbox.unread(at - WAKE_WINDOW_MS)) {
      const { bot, at: arrived } = ask;
      if (!Number.isFinite(arrived) || arrived <= (woken.get(bot)?.newest ?? -Infinity)) continue;
      const was = out.get(bot);
      out.set(bot, { first: Math.min(was?.first ?? arrived, arrived), newest: Math.max(was?.newest ?? arrived, arrived), lastWake: woken.get(bot)?.at ?? null, asks: [...(was?.asks ?? []), ask] });
    }
    return out;
  }

  /** When `bot`'s next wake is due: `WAKE_AFTER_MS` after its first unwoken ask, and never sooner after its last wake. */
  const dueAt = ({ first, lastWake }) => Math.max(first + WAKE_AFTER_MS, lastWake === null ? -Infinity : lastWake + WAKE_AFTER_MS);

  return {
    /** When the alarm should next run for a wake, or null when no ask waits unwoken. */
    wake(at = now()) {
      if (!enabled()) return null;
      let next = null;
      for (const each of owed(at).values()) {
        const due = dueAt(each);
        if (next === null || due < next) next = due;
      }
      return next;
    },
    /** One bot called now for all it has unread, whenever it came (`botsSwitch.js`): its answer. What it was called for wakes it no second time. */
    call(bot, at = now()) {
      const asks = (inbox?.unread?.(0) ?? []).filter((ask) => ask.bot === bot);
      sql.exec("INSERT INTO ws_bot_wakes (bot, newest, at) VALUES (?, ?, ?) ON CONFLICT(bot) DO UPDATE SET newest = excluded.newest, at = excluded.at", bot, at, at);
      let named = {};
      try {
        named = wakeAsk(bot, asks, { reads, line, urgent });
      } catch {
        // As in `run`: one that cannot name its ask is still a call.
      }
      return tell({ type: "wake", bot, ...named });
    },
    /** Each bot whose wake is due now is called once; `[{bot}]`, the bots called. */
    run(at = now()) {
      if (!enabled()) return [];
      const woke = [];
      for (const [bot, each] of owed(at)) {
        if (woke.length >= MAX_WAKES_PER_RUN) break;
        if (dueAt(each) > at) continue;
        sql.exec("INSERT INTO ws_bot_wakes (bot, newest, at) VALUES (?, ?, ?) ON CONFLICT(bot) DO UPDATE SET newest = excluded.newest, at = excluded.at", bot, each.newest, at);
        try {
          let named = {};
          try {
            named = wakeAsk(bot, each.asks, { reads, line, urgent });
          } catch {
            // A wake that cannot name its ask still wakes the bot, as it did before.
          }
          tell({ type: "wake", bot, ...named });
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
