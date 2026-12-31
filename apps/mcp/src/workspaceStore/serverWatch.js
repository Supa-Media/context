/**
 * Whether the server a workspace's bots work on can take work, looked at every five minutes by plain code and no model
 * (Seyi, 2026-12-27; docs/decisions/app-and-console/server-boxes.md, "Whether it is up is looked at every five
 * minutes"). It runs in the workspace object, so it goes on when the server does not.
 *
 * - **Which computers.** Only one kept for every bot of the workspace (`machineRoom.js` `keptForAll`). Somebody's laptop
 *   sleeps when they do, and nobody is told of it.
 * - **Up** is: its runner said how it is within the last three minutes (it does every minute), and says it is ready for
 *   work. Not whether it is connected: a server that lost its power keeps its socket, and each release of Context cuts
 *   every one for some seconds.
 * - **The day's minutes.** Each look counts for five minutes of the Eastern day it is in, up or not. Time nobody looked
 *   is in neither, so it is never counted as up. The hourly `source: server` sync writes them into a sheet
 *   (`data/sync/runServer.js`), which the uptime metric reads.
 * - **Who is told.** Two looks in a row must agree, so a reconnection tells nobody. Then the routines that wait for it
 *   (`routines/when-server-down/`, `when-server-back/`) go to whoever holds their seats, once for each stop
 *   (`routineClock.js` `happened`). No bot or person is named here.
 *
 * What it keeps: computer ids, days, minutes and times.
 */

import { botOf, dayOf } from "./machines.js";
import { keptForAll, worksAsOwn } from "./machineRoom.js";

/** How often it looks, and so how much of a day one look stands for. */
export const LOOK_MS = 5 * 60 * 1000;
/** A runner says how it is every minute; one that has said nothing for this long is not there. */
export const SILENT_MS = 3 * 60 * 1000;
/** Looks in a row that must agree before anybody is told. */
export const LOOKS_TO_TELL = 2;
const ZONE = "America/New_York";
const DAYS_KEPT_MS = 35 * 24 * 60 * 60 * 1000;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_server_days (day TEXT NOT NULL, machine TEXT NOT NULL, minutes INTEGER NOT NULL, up INTEGER NOT NULL, PRIMARY KEY (day, machine))",
  // `up` is how it was at the last look, `looks` how many in a row said so, `told` 1 from the word that it is down to the word that it is back.
  "CREATE TABLE IF NOT EXISTS ws_server_state (machine TEXT PRIMARY KEY, at INTEGER NOT NULL, up INTEGER NOT NULL, looks INTEGER NOT NULL, told INTEGER NOT NULL)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Whether a computer is there: its runner is connected and has said how it is lately. */
const isThere = (machine, online, at) => online(machine.id) === true && at - (machine.seenAt ?? 0) <= SILENT_MS;

/**
 * Since when every computer a bot held to its person's own could work on has said nothing, or null while one of them is
 * there, or when there is none. `want.machineId` is the card's one computer, or "any".
 */
export function awaySince(machines, online, rawBot, want, at) {
  const bot = botOf(rawBot);
  if (bot === null) return null;
  const named = want?.machineId === undefined || want.machineId === null || want.machineId === "any" ? null : want.machineId;
  const its = machines.list().filter((machine) => (named === null ? machine.ownerId === bot.ownerId : machine.id === named && worksAsOwn(machine, bot.ownerId)));
  if (its.length === 0 || its.some((machine) => machine.seenAt === null || isThere(machine, online, at))) return null;
  return Math.max(...its.map((machine) => machine.seenAt));
}

/** @param {{servers: () => any[], happened: (event: string, at: number) => {outcome: string}[], now?: () => number}} deps */
export function serverWatch(sql, { servers, happened, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  // full-scan-ok: one row for each server kept for the bots here.
  const states = () => new Map(all(sql.exec("SELECT machine, at, up, looks, told FROM ws_server_state")).map((row) => [row.machine, row]));
  const isUp = (machine, at) => at - (machine.seenAt ?? 0) <= SILENT_MS && machine.status?.ready !== false;

  /** Tells whoever waits for `event`. False when that failed, so the next look tells them. */
  function tell(event, machine, at) {
    try {
      const outcomes = happened(event, at).map(({ outcome }) => outcome);
      console.log(JSON.stringify({ event: "server_watch", said: event, machine, outcomes }));
      return true;
    } catch (error) {
      console.log(JSON.stringify({ event: "server_watch_tell_failed", said: event, machine, reason: String(error?.name ?? "Error") }));
      return false;
    }
  }

  return {
    /** When it next looks, or null while no server is kept for the bots here. */
    wake(at = now()) {
      const kept = servers();
      if (kept.length === 0) return null;
      const held = states();
      return Math.min(...kept.map(({ id }) => (held.has(id) ? Number(held.get(id).at) + LOOK_MS : at)));
    },
    /** One look at each server that is due one. */
    run(at = now()) {
      const kept = servers();
      const held = states();
      // A server given up or lent to somebody again is nobody's to watch.
      for (const machine of held.keys()) if (!kept.some(({ id }) => id === machine)) sql.exec("DELETE FROM ws_server_state WHERE machine = ?", machine);
      const day = dayOf(at, ZONE);
      for (const machine of kept) {
        const last = held.get(machine.id);
        if (last !== undefined && at - Number(last.at) < LOOK_MS) continue;
        const up = isUp(machine, at) ? 1 : 0;
        const minutes = LOOK_MS / 60_000;
        sql.exec("INSERT INTO ws_server_days (day, machine, minutes, up) VALUES (?, ?, ?, ?) ON CONFLICT(day, machine) DO UPDATE SET minutes = minutes + excluded.minutes, up = up + excluded.up", day, machine.id, minutes, up * minutes);
        const looks = last !== undefined && Number(last.up) === up ? Number(last.looks) + 1 : 1;
        let told = Number(last?.told ?? 0);
        if (looks >= LOOKS_TO_TELL && told === up && tell(up === 1 ? "server-back" : "server-down", machine.id, at)) told = 1 - up;
        sql.exec("INSERT INTO ws_server_state (machine, at, up, looks, told) VALUES (?, ?, ?, ?, ?) ON CONFLICT(machine) DO UPDATE SET at = excluded.at, up = excluded.up, looks = excluded.looks, told = excluded.told", machine.id, at, up, looks, told);
      }
      sql.exec("DELETE FROM ws_server_days WHERE day < ?", dayOf(at - DAYS_KEPT_MS, ZONE));
    },
    /** Each Eastern day looked at, oldest first: `{day, minutes, up}`, every server's added together. */
    // full-scan-ok: 35 days kept, one row a server each, read once an hour.
    days: () => all(sql.exec("SELECT day, SUM(minutes) AS minutes, SUM(up) AS up FROM ws_server_days GROUP BY day ORDER BY day")).map((row) => ({ day: row.day, minutes: Number(row.minutes), up: Number(row.up) })),
  };
}

/** The workspace object's own wiring (`workspaceStore.js`). */
export function serverWatchHere(store) {
  return serverWatch(store.sql, {
    servers: () => store.machines.list().filter(keptForAll),
    happened: (event, at) => store.areaRoutines.happened(event, at),
  });
}
