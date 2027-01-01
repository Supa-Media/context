/**
 * A workspace's object telling each person it names on a row, member or not, that it does (`grantInbox.js`). Only
 * `user` and `email` grants are told: a group's and `members` reach people who are in the workspace.
 *
 * **Every change is heard.** A trigger on the grant rows marks them changed in the same transaction as the change,
 * whichever writer made it (a share from the app or an AI client, a push, a removal, an erase), so none has to
 * remember to. An object that never told anybody starts marked, which is the backfill.
 *
 * **One entry a person, the whole of it.** Each person is owed everything this workspace grants them now, not a list
 * of changes: a send that fails is simply sent again as it then stands, and one person who cannot be told holds up
 * nobody else. The order each entry carries only rises, and never falls behind the clock, so a restored object is
 * believed again.
 */

import { MAX_GRANTS_TOLD, recipientKey } from "./grantInbox.js";

const SCHEMA = [
  // Whom this workspace has told, what (`told`: the rows, as sent), and whether something newer is owed.
  `CREATE TABLE IF NOT EXISTS ws_grant_told (who TEXT PRIMARY KEY, told TEXT NOT NULL, seq INTEGER NOT NULL, due INTEGER, tries INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS ws_grant_told_due ON ws_grant_told (due) WHERE due IS NOT NULL`,
  // `changed`: 1 while the grant rows changed since they were last read. `key`: the inbox key they were told under.
  // `last`: the highest order given to an entry.
  `CREATE TABLE IF NOT EXISTS ws_grant_news (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `INSERT OR IGNORE INTO ws_grant_news (name, value) VALUES ('changed', '1')`,
  `CREATE TRIGGER IF NOT EXISTS ws_grant_news_in AFTER INSERT ON ws_access WHEN NEW.grantees <> '[]' BEGIN UPDATE ws_grant_news SET value = '1' WHERE name = 'changed'; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_grant_news_out AFTER DELETE ON ws_access WHEN OLD.grantees <> '[]' BEGIN UPDATE ws_grant_news SET value = '1' WHERE name = 'changed'; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_grant_news_set AFTER UPDATE OF grantees ON ws_access BEGIN UPDATE ws_grant_news SET value = '1' WHERE name = 'changed'; END`,
];

/** People told at once, and in one run of the alarm: the rest are due again right after. */
const AT_ONCE = 6;
const A_RUN = 60;
/** A failed send waits a minute, twice as long each time it fails again, up to six hours. */
const FIRST_WAIT_MS = 60_000;
const LONGEST_WAIT_MS = 6 * 60 * 60_000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `inboxes`: `grantInboxes(env)`, or null where there is no way to tell anybody. `transact(work)` runs `work` in one
 * storage transaction. Make after `workspaceAccess(sql)`, whose rows the triggers watch.
 */
export function grantNews(sql, { inboxes, workspaceId, transact = (work) => work(), now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  const meta = (name) => all(sql.exec("SELECT value FROM ws_grant_news WHERE name = ?", name))[0]?.value ?? null;
  const setMeta = (name, value) => sql.exec("INSERT INTO ws_grant_news (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, value);

  /** Everyone named here now: their key → their rows, newest grant first. */
  function named() {
    const people = new Map();
    for (const row of all(sql.exec("SELECT token, kind, grantees FROM ws_access INDEXED BY ws_access_granted WHERE grantees <> '[]' ORDER BY kind, token"))) {
      for (const grantee of JSON.parse(row.grantees)) {
        if (grantee.kind !== "user" && grantee.kind !== "email") continue;
        const who = recipientKey(grantee);
        if (!people.has(who)) people.set(who, new Map());
        const rows = people.get(who);
        rows.set(`${row.kind}:${row.token}`, { token: row.token, kind: row.kind, at: Number(grantee.grantedAt ?? 0) });
      }
    }
    return new Map([...people].map(([who, rows]) => [who, JSON.stringify([...rows.values()].sort((a, b) => b.at - a.at).slice(0, MAX_GRANTS_TOLD).map(({ token, kind }) => ({ token, kind })))]));
  }

  /** Owe everyone whose rows are not what they were last told. In one transaction with clearing the mark. */
  function look(key) {
    const again = meta("key") !== key;
    if (meta("changed") !== "1" && !again) return;
    transact(() => {
      const people = named();
      // full-scan-ok: one row a person told, all compared, and only after a grant changed.
      const told = new Map(all(sql.exec("SELECT who, told, seq FROM ws_grant_told")).map((row) => [row.who, row]));
      for (const who of told.keys()) if (!people.has(who)) people.set(who, "[]");
      const seq = Math.max(Number(meta("last") ?? 0) + 1, now());
      for (const [who, rows] of people) {
        const last = told.get(who);
        if (last !== undefined && last.told === rows && !again) continue;
        sql.exec(
          `INSERT INTO ws_grant_told (who, told, seq, due) VALUES (?, ?, ?, ?)
           ON CONFLICT(who) DO UPDATE SET told = excluded.told, seq = excluded.seq, due = excluded.due, tries = 0`,
          who, rows, seq, now(),
        );
      }
      setMeta("last", String(seq));
      setMeta("changed", "0");
      setMeta("key", key);
    });
  }

  async function tell({ who, told, seq, tries }, workspace) {
    const at = who.indexOf(":");
    try {
      await inboxes.put({ kind: who.slice(0, at), id: who.slice(at + 1) }, { workspaceId: workspace, seq: Number(seq), grants: JSON.parse(told) });
    } catch {
      const wait = Math.min(FIRST_WAIT_MS * 2 ** Math.min(Number(tries), 20), LONGEST_WAIT_MS);
      sql.exec("UPDATE ws_grant_told SET due = ?, tries = tries + 1 WHERE who = ? AND seq = ?", now() + wait, who, seq);
      return false;
    }
    // Only what was sent is settled: a change made meanwhile is another `seq`, and stays owed.
    // Who holds nothing now is forgotten, address and all; `last` keeps a later grant's order past what they were sent.
    if (told === "[]") sql.exec("DELETE FROM ws_grant_told WHERE who = ? AND seq = ?", who, seq);
    else sql.exec("UPDATE ws_grant_told SET due = NULL, tries = 0 WHERE who = ? AND seq = ?", who, seq);
    return true;
  }

  return {
    /** When there is next somebody to tell, or null. */
    wake() {
      if (inboxes === null || workspaceId() === null) return null;
      if (meta("changed") === "1") return now();
      const next = all(sql.exec("SELECT MIN(due) AS due FROM ws_grant_told WHERE due IS NOT NULL"))[0]?.due ?? null;
      return next === null ? null : Number(next);
    },
    /**
     * The object's first call since it woke: `arm()` its alarm where somebody is owed. It is how a workspace that has
     * told nobody yet, or whose inboxes moved under a new secret, starts to. Behind the answer (`later`), and never
     * the call's failure.
     */
    started(arm, later) {
      if (inboxes === null) return;
      later((async () => {
        try {
          if (meta("key") !== (await inboxes.key())) setMeta("changed", "1");
          if (this.wake() !== null) arm();
        } catch {
          // The next wake asks again.
        }
      })());
    },
    /** Tell everyone due, `{told, owed}`: counts only, never who. */
    async run() {
      const workspace = workspaceId();
      if (inboxes === null || workspace === null) return { told: 0, owed: 0 };
      look(await inboxes.key());
      const due = all(sql.exec("SELECT who, told, seq, tries FROM ws_grant_told WHERE due IS NOT NULL AND due <= ? ORDER BY due LIMIT ?", now(), A_RUN));
      let told = 0;
      for (let from = 0; from < due.length; from += AT_ONCE) {
        const sent = await Promise.all(due.slice(from, from + AT_ONCE).map((entry) => tell(entry, workspace)));
        told += sent.filter(Boolean).length;
      }
      return { told, owed: Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_grant_told WHERE due IS NOT NULL"))[0]?.n ?? 0) };
    },
  };
}
