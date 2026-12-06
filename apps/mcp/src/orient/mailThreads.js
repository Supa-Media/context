/**
 * Mail threads in orient (`projects/mail-threading/about.md`, draft 3 §3): an area's view lists its open threads,
 * asks waiting longest first, notes apart; the org view gives each area its open asks, its longest wait and what moved
 * in the last day. Every reading is stamped "as of". Closed threads (and notes and answered threads quiet for a day,
 * which close themselves) are hidden unless the caller passes `all: true`.
 *
 * The threads come from the workspace object (`store/objectMail.js` `threads`), judged as a read: a thread in a note
 * this reader may not open shows as "private thread", with no topic and no names, and still counts (Q5).
 */

import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";

const { titleOf } = mailThreads;

const HOUR = 60 * 60 * 1000;
/** A wait this long is flagged in every view (draft 3 §3: "a flag past 24 hours"). */
export const LONG_WAIT_MS = 24 * HOUR;
/** Threads one area's view lists of each kind before "N more". */
export const THREADS_SHOWN = 25;

const asOf = (now) => new Date(now).toISOString().replace(/:\d{2}\.\d{3}Z$/, "Z");

/** "3h", "26h", "45m": how long since `iso`. */
export function waited(iso, now) {
  const ms = Math.max(0, now - Date.parse(iso));
  return ms < HOUR ? `${Math.floor(ms / 60000)}m` : `${Math.floor(ms / HOUR)}h`;
}

/** The threads in `prefixes`' notes, flattened with their note: `[{...thread, path}]`, or null where unserved. */
export async function threadsIn(store, prefixes, { all = false } = {}) {
  if (prefixes.length === 0) return [];
  const answer = (await store?.objectMail?.threads?.(prefixes, { all })) ?? null;
  if (answer === null) return null;
  return answer.notes.flatMap((note) => note.threads.map((thread) => ({ ...thread, path: note.path, folder: note.folder })));
}

/** A thread as one line of an area's view. */
function threadLine(thread, now) {
  const long = thread.state === "waiting" && now - Date.parse(thread.since) >= LONG_WAIT_MS ? " (over 24h)" : "";
  if (thread.private === true) {
    const state = thread.state === "waiting" ? `waiting ${waited(thread.since, now)}${long}` : `${thread.state} ${waited(thread.since, now)}`;
    return `- private thread: ${state}`;
  }
  const people = thread.to && thread.to !== "everyone" ? `${thread.from} → ${thread.to}` : thread.from;
  const state =
    thread.state === "waiting"
      ? `waiting on ${thread.waitingOn} ${waited(thread.since, now)}${long}`
      : thread.state === "closed"
        ? `closed ${waited(thread.since, now)} ago${thread.archived ? " (archived at launch)" : thread.auto ? " (quiet 24h)" : thread.closedBy ? ` by ${thread.closedBy}` : ""}`
        : `${thread.state} ${waited(thread.since, now)}`;
  return `- ${thread.id} ${titleOf(thread)} — ${people}, ${state}, ${thread.replies} ${thread.replies === 1 ? "reply" : "replies"} · ${thread.path}`;
}

const byLongestWait = (a, b) => Date.parse(a.since) - Date.parse(b.since);
const capped = (lines, label) => (lines.length > THREADS_SHOWN ? [...lines.slice(0, THREADS_SHOWN), `- (+${lines.length - THREADS_SHOWN} more ${label})`] : lines);

/** `## Mail threads` for one area's view: open asks longest wait first, then notes; or null where unserved. */
export async function areaThreadsSection(store, area, { all = false, now = Date.now() } = {}) {
  const threads = await threadsIn(store, [`${area}/mail/`], { all });
  if (threads === null) return null;
  const asks = threads.filter((thread) => thread.state === "waiting").sort(byLongestWait);
  const rest = threads.filter((thread) => thread.state !== "waiting").sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
  const lines = [`## Mail threads (${all ? "all" : "open"}, as of ${asOf(now)})`];
  if (threads.length === 0) lines.push(all ? "No threads in this area's mail." : "No open threads: nothing waits on anyone here.");
  if (asks.length) lines.push("Waiting, longest first:", ...capped(asks.map((thread) => threadLine(thread, now)), "waiting"));
  if (rest.length) lines.push(all ? "Notes, answered and closed:" : "Notes and answered (nobody owes a reply):", ...capped(rest.map((thread) => threadLine(thread, now)), "threads"));
  if (!all) lines.push("Closed threads, and notes and answered threads quiet for 24 hours, are hidden: orient { area, all: true } lists them.");
  return lines.join("\n");
}

/**
 * Each area's mail in one line for the org view: open asks, the longest wait (flagged past 24 hours) and threads that
 * moved in the last 24 hours. A Map of area → line; empty where unserved.
 */
export async function areaMailSummaries(store, areas, { now = Date.now() } = {}) {
  const out = new Map();
  if (areas.length === 0) return out;
  const threads = await threadsIn(store, areas.map((area) => `${area}/mail/`));
  if (threads === null) return out;
  for (const area of areas) {
    const prefix = `${area}/mail/`;
    // A private thread has no path, only the folder it was read under: it counts here all the same (Q5).
    const mine = threads.filter((thread) => thread.folder === prefix);
    const asks = mine.filter((thread) => thread.state === "waiting").sort(byLongestWait);
    const moved = mine.filter((thread) => now - Date.parse(thread.lastAt) < LONG_WAIT_MS).length;
    if (asks.length === 0 && moved === 0) {
      out.set(area, `mail: no open asks (as of ${asOf(now)})`);
      continue;
    }
    const longest = asks.length ? `, longest wait ${waited(asks[0].since, now)}${now - Date.parse(asks[0].since) >= LONG_WAIT_MS ? " (over 24h)" : ""}` : "";
    out.set(area, `mail: ${asks.length} open ${asks.length === 1 ? "ask" : "asks"}${longest}; ${moved} ${moved === 1 ? "thread" : "threads"} moved in 24h (as of ${asOf(now)})`);
  }
  return out;
}

/** Threads one check-in names before "N more". */
export const MOVED_SHOWN = 10;

/**
 * A check-in's threads that moved (draft 3 §3: "2 threads moved: Memory to staging (Workhorse replied), Splice scan
 * (waiting on Billy, 3h)"): the open threads in the mail notes the check-in's items name, moved since the last check,
 * newest first. Lines to add, or none where the object can't say.
 */
export async function threadsMovedLines(store, notes, { since = null, now = Date.now() } = {}) {
  const paths = [...new Set(notes.filter((path) => typeof path === "string" && /(^|\/)mail\/[^/]+$/.test(path)))];
  if (paths.length === 0) return [];
  const folders = [...new Set(paths.map((path) => path.slice(0, path.lastIndexOf("/") + 1)))];
  const threads = await threadsIn(store, folders);
  if (threads === null) return [];
  const after = typeof since === "number" && Number.isFinite(since) ? since : -Infinity;
  const moved = threads
    .filter((thread) => paths.includes(thread.path) && Date.parse(thread.lastAt) > after)
    .sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
  if (moved.length === 0) return [];
  const line = (thread) => {
    const state = thread.state === "waiting" ? `waiting on ${thread.waitingOn}, ${waited(thread.since, now)}` : thread.state;
    return `- ${thread.id} ${titleOf(thread)} (${state}) · ${thread.path}`;
  };
  return [
    `${moved.length} ${moved.length === 1 ? "thread" : "threads"} moved:`,
    ...moved.slice(0, MOVED_SHOWN).map(line),
    ...(moved.length > MOVED_SHOWN ? [`- (+${moved.length - MOVED_SHOWN} more)`] : []),
  ];
}

/** How far back the dry run's tally reads. */
export const FILED_WINDOW_MS = 7 * LONG_WAIT_MS;
/** Senders the tally names before "N more". */
export const FILED_SHOWN = 15;

/**
 * The threads dry run, for the roster (draft 3 §5: "every scripted sender at zero before launch"): how many lines bots
 * sent to agent mail in the last 7 days, how many launch would refuse (or refused), from whom and where, and how many
 * refusals the sender fixed on its next try. `prefixes` null reads every mail folder this reader may see. Lines to add,
 * or none where the object can't say or no bot sent any.
 */
export async function filedLines(store, prefixes = null, { now = Date.now() } = {}) {
  const rows = (await store?.objectMail?.tally?.(prefixes, now - FILED_WINDOW_MS)) ?? null;
  if (rows === null || rows.length === 0) return [];
  const sum = (key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
  const total = sum("filed") + sum("refused") + sum("wouldRefuse");
  const off = rows.filter((row) => row.refused + row.wouldRefuse > 0);
  const head = `Threads, last 7 days (as of ${asOf(now)}): ${total} bot ${total === 1 ? "line" : "lines"} in agent mail, ${sum("wouldRefuse")} launch would refuse, ${sum("refused")} refused${sum("refused") ? ` (${sum("fixed")} fixed on the next try)` : ""}.`;
  const named = off.slice(0, FILED_SHOWN).map((row) => `- ${row.sender}${row.client ? ` (${row.client})` : ""}: ${row.refused + row.wouldRefuse} of ${row.filed + row.refused + row.wouldRefuse} without topic or thread · ${row.path}`);
  return [head, ...named, ...(off.length > FILED_SHOWN ? [`- (+${off.length - FILED_SHOWN} more senders)`] : []), ...readerLines(rows, sum)];
}

/**
 * Agent mail v2's dry run (changes 1 and 3): new asks that named no reader, and sends from a connection bound as
 * several bots that named none, per sender. Enforcement waits until both read zero for scripted senders.
 */
function readerLines(rows, sum) {
  const unnamed = sum("unnamed");
  const unbound = sum("unbound");
  if (unnamed === 0 && unbound === 0) return [];
  const off = rows.filter((row) => (Number(row.unnamed) || 0) + (Number(row.unbound) || 0) > 0);
  const head = `Named readers, last 7 days: ${unnamed} new ${unnamed === 1 ? "ask" : "asks"} named no reader, ${unbound} ${unbound === 1 ? "send" : "sends"} from a several-bot connection named no bot (launch would refuse both).`;
  const named = off.slice(0, FILED_SHOWN).map((row) => `- ${row.sender}${row.client ? ` (${row.client})` : ""}: ${Number(row.unnamed) || 0} unnamed, ${Number(row.unbound) || 0} no bot named · ${row.path}`);
  return [head, ...named, ...(off.length > FILED_SHOWN ? [`- (+${off.length - FILED_SHOWN} more senders)`] : [])];
}
