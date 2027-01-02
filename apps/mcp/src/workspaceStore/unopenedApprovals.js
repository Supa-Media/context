/**
 * An approval nobody has opened (Dev2, 2026-12-25: "my asisstant can raise up to me if i havent seen in and its genuinely
 * important"; `docs/decisions/identity-and-access/tex-as-assistant.md`). An ask for
 * approval goes straight to the person. Where Tex is their assistant, it is also remembered here, and one they have not
 * opened `RAISE_AFTER_MS` later wakes their Tex, which decides whether it is worth a text. Tex never answers it for them.
 *
 * What is kept is a thread and a time, and no words. A row leaves when it comes due, whatever came of it, so one ask
 * wakes Tex once; asked again, it waits again. The wake is `wakeTexInbox`: the account id and nothing of the ask.
 */

import { obligations } from "./obligations.js";
import { standing } from "./mailRows/reads.js";
import { mailSeen } from "./mailRows/seen.js";
import { MAIL_ROW_TABLES as T } from "./mailRows/schema.js";
import { TEX, texInboxIn, wakeTexInbox } from "./texInbox.js";

/** How long an approval is the person's alone before their Tex hears they have not opened it. */
export const RAISE_AFTER_MS = 60 * 60 * 1000;
/** Tex goes through its own mail apart from its person's asks, so an approval waits this long for that to be done. */
export const BUSY_MS = 10 * 60 * 1000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const made = new WeakSet();
/** How each object is told its next time changed (`dueTimes.js`): a row is written behind the save, after the alarm was set. */
const arms = new WeakMap();

function ready(sql) {
  if (made.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_unopened_approvals (account TEXT NOT NULL, thread TEXT NOT NULL, due_at INTEGER NOT NULL, PRIMARY KEY (account, thread)) WITHOUT ROWID");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_unopened_approvals_due ON ws_unopened_approvals (due_at)");
  made.add(sql);
}

/** Whether Tex works a position for the person with this account in this org chart. */
const hasTex = (seats, account) => seats.some((seat) => seat.tex === true && seat.actor === account);

/** An approval was asked of the person `account` at `at`, in the mail thread `thread` (its row's id): remembered where Tex is their assistant. */
export function awaitOpening(sql, { account, thread, at, seats }) {
  if (!texInboxIn(sql) || !hasTex(seats, account)) return;
  ready(sql);
  sql.exec("INSERT INTO ws_unopened_approvals (account, thread, due_at) VALUES (?, ?, ?) ON CONFLICT (account, thread) DO UPDATE SET due_at = excluded.due_at", account, thread, at + RAISE_AFTER_MS);
  arms.get(sql)?.();
}

/** Whether the person with this account has read a mail thread to its end; null for a thread that is not there. */
export function hasOpened(sql, account, threadId) {
  const last = all(sql.exec(`SELECT last_at FROM ${T.threads} WHERE id = ?`, threadId))[0]?.last_at;
  return last === undefined ? null : mailSeen(sql).at(account, threadId) >= last;
}

/** Whether a thread still waits on somebody: asked of them alone it is only a wait, and one that reached them through Tex's position is owed. */
function isOpen(sql, account, threadId, now) {
  const row = all(sql.exec(`SELECT * FROM ${T.threads} WHERE id = ?`, threadId))[0];
  if (row === undefined) return false;
  if (standing(row, now).state === "waiting") return true;
  return all(sql.exec("SELECT 1 FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ? AND owed_by = ? AND receipt IS NULL LIMIT 1", row.note_id, threadId.slice(row.note_id.length + 1), account)).length > 0;
}

/** The alarm's half; `arm` is told of each new row. `wake()` says when the next one comes due, `run()` wakes the Tex of whoever has not opened theirs. */
export function unopenedApprovals(sql, { now = Date.now, arm = () => {}, paused = () => false } = {}) {
  ready(sql);
  arms.set(sql, arm);
  return {
    wake: () => all(sql.exec("SELECT MIN(due_at) AS at FROM ws_unopened_approvals"))[0]?.at ?? null,
    run(at = now()) {
      // Tex has no position while the chart is off here, so each waits for it to be on again.
      if (paused()) {
        sql.exec("UPDATE ws_unopened_approvals SET due_at = ? WHERE due_at <= ?", at + RAISE_AFTER_MS, at);
        return 0;
      }
      const waiting = new Set();
      obligations(sql);
      for (const { account, thread } of all(sql.exec("SELECT account, thread FROM ws_unopened_approvals WHERE due_at <= ?", at))) {
        const raise = texInboxIn(sql) && isOpen(sql, account, thread, at) && hasOpened(sql, account, thread) === false;
        if (raise && all(sql.exec("SELECT 1 FROM ws_obligations WHERE owed_by = ? AND handled_by = ? AND receipt IS NULL LIMIT 1", account, TEX)).length > 0) {
          sql.exec("UPDATE ws_unopened_approvals SET due_at = ? WHERE account = ? AND thread = ?", at + BUSY_MS, account, thread);
          continue;
        }
        sql.exec("DELETE FROM ws_unopened_approvals WHERE account = ? AND thread = ?", account, thread);
        if (raise) waiting.add(account);
      }
      for (const account of waiting) wakeTexInbox(sql, account);
      return waiting.size;
    },
  };
}
