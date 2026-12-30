/**
 * Keeps a coordinator's free threads busy (SUPA-473; Dev, 2026-12-26: "bots arent using their helpers", "ideally all
 * helpers are running at all hours"). Its prompt has always said to fill every slot, and nothing made it. Two rules:
 *
 * - **Nothing it can do is left while a thread is free.** What the coordinator still leaves after being told once is
 *   started for it, most urgent first (`picksOf`, run by `coordinator.mjs`). Never a person's message, a row on hold, a
 *   project another open thread is on, or more than the ledger allows (`work.mjs`: slots, box memory, a run nearly over);
 *   nothing once the bot is at its daily limit. The same row is not started twice in `AGAIN_MS`, unless the first start
 *   led to a new pull request.
 * - **Straight on to the project's next change.** A finished thread settles its row for the whole run, and a project's row
 *   looks the same after a change as before it, so the project then waited for another run, hours later. While the bot
 *   still holds it, its row now comes back (`goOn`). Each new pull request earns another return; without one it returns
 *   once, to be passed on, blocked or finished, and then rests, so a project that can't move never goes round.
 *
 * On unless the runner Worker's KEEP_BUSY is "0" or "off". It runs in the box, so it imports only what is copied there.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromPerson } from "./personFirst.mjs";
import { mayJoin } from "./threadMore.mjs";

export const keepBusyOn = (value = process.env.KEEP_BUSY) => value !== "0" && value !== "off";

/** A row started for the bot is not started for it again within this long, in this run or a later one. */
export const AGAIN_MS = 6 * 60 * 60_000;
/** Of one row's versions, this many starts in that time: a thread that only rewrites a status makes a new version. */
export const MAX_STARTS = 6;
/** Changes one project may go through in one run. */
export const MAX_CHANGES = 12;

const read = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };
const keyOf = (task) => task.id + ":" + task.version;

/** `projects/backlog/x` of any note in that project, or null for a note in none. */
export function projectOf(note) {
  return /^(?:.*\/)?projects\/(?:backlog\/)?[^/]+(?=\/)/.exec(String(note ?? ""))?.[0] ?? null;
}

// ── Straight on to the next change (`work.mjs`) ──

/** A project's row was settled as done: keeps whether that change moved it, for `goOn`. */
export function changeDone(dir, state, claim, job, evidence) {
  if (!keepBusyOn() || job.route?.kind !== "project" || /^cancelled:/i.test(evidence)) return;
  const id = claim.split(":")[0];
  const was = state.projects?.[id] ?? { pulls: [], still: 0 };
  const pull = job.dispatch ? read(join(dir, "threads.json"))?.threads?.find((t) => t.id === "t-" + job.group)?.pr : null;
  const link = typeof pull === "string" ? pull : pull?.url ?? pull?.number ?? null;
  const moved = link !== null && !was.pulls.includes(link);
  (state.projects ??= {})[id] = { pulls: moved ? [...was.pulls, link] : was.pulls, still: moved ? 0 : was.still + 1, claim, moved };
}

const NEXT = "The last change on this project is done, and the project is still open and yours. Go straight on: do its next change now. If none is left, close the project. A check another bot would make is a fresh subagent's to do. If it has to wait, record what it waits on.";
const STILL = "The last work on this project ended with no new pull request, and the project is still open and yours. Do its next change, close it if nothing is left, have a fresh subagent make a check another bot would make, or record what it waits on. Don't check its status again.";

/** After a fresh read of the list: the projects settled this run that the bot still holds, unchanged, are work again. */
export function goOn(state) {
  if (!keepBusyOn()) return;
  for (const task of state.view.tasks) {
    const project = state.projects?.[task.id];
    const claim = keyOf(task);
    if (project?.claim !== claim || task.kind !== "project" || task.disposition !== "actionable" || task.holds !== true || state.jobs[claim]?.status !== "verified") continue;
    project.claim = null;
    if (project.still <= 1 && project.pulls.length < MAX_CHANGES) state.jobs[claim] = { status: "retry", remains: project.moved ? NEXT : STILL };
  }
}

// ── What is left while a thread is free (`coordinatorLedger.mjs`, `coordinator.mjs`) ──

/**
 * The open thread that is already on a row's project, by the rows it took or the words it was started with, or null.
 * Two threads on one project would change the same files.
 */
export function threadOn(state, threads, row) {
  const project = projectOf(row.note);
  if (project === null) return null;
  const named = new RegExp(`(?:^|[^\\w-])${project.split("/").pop().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
  const notes = new Map();
  for (const job of Object.values(state.jobs)) if (job.dispatch && job.status === "claimed") notes.set("t-" + job.group, [...(notes.get("t-" + job.group) ?? []), projectOf(job.route?.note)]);
  // A folder named with one everyday word would match any brief: only its whole path does.
  const said = (t) => [t.name, t.description, t.brief].some((words) => typeof words === "string" && (words.includes(project + "/") || (/-/.test(project.split("/").pop()) && named.test(words))));
  return threads.find((t) => notes.get(t.id)?.includes(project) || said(t))?.id ?? null;
}

/** The rows of a snapshot that a free thread could be on: the bot's to do now, not a person's, and with no thread on them. */
export const startable = (snapshot) => (snapshot.free > 0 && !snapshot.late
  ? [...snapshot.work, ...(snapshot.rest ?? [])].filter((row) => row.disposition === "actionable" && !row.onIt && !row.with && !fromPerson(row)) : []);

/** Rows whose project a running thread is on: they go to that thread, which knows it (`threadMore.mjs`). */
export const joinable = (snapshot, env = process.env) => (env.THREAD_MORE !== "0" && snapshot.free > 0 && !snapshot.late
  ? [...snapshot.work, ...(snapshot.rest ?? [])].filter((row) => row.disposition === "actionable" && !row.onIt && mayJoin(row) && (snapshot.threads ?? []).some((t) => t.id === row.with && !t.ended)) : []);

const startOf = (row) => row.key + (row.changes ? "+" + row.changes : "");
const idOf = (start) => start.split(":")[0];

/** Forgets the starts that led to a new pull request, so the next change, in this run or a later one, is not held back. */
export function forgetMoved(started, work) {
  for (const { key, changes } of work) if (changes > 0) for (const start of Object.keys(started)) {
    if (idOf(start) === idOf(key) && (Number(start.split("+")[1]) || 0) < changes) delete started[start];
  }
}

const sizeOf = (row) => (row.kind === "project" || row.step === "code" ? "large" : row.kind === "comment" ? "small" : "medium");
const last = (note) => String(note ?? "").split("/").filter(Boolean).at(-1) ?? "";
function nameOf(row) {
  const project = projectOf(row.note)?.split("/").pop();
  if (row.kind === "project") return `Next change on ${project ?? last(row.note)}`;
  if (row.step) return `${row.step} step${project ? ` of ${project}` : ""}`;
  return `${row.kind === "comment" ? "Comment" : row.kind === "mail" ? "Mail" : "Work"}${row.from ? ` from ${row.from}` : ""}${project ? ` on ${project}` : ""}`;
}

/** Mail and comments about no project that one thread is started on together. Few, because nobody has read how big each is. */
export const QUICK_ROWS = 3;
const JOINED = "These rows are about the project you are on, so they are yours too. If the answer is already there, or a row asks nothing of your bot, say so with the link. Otherwise do what each asks, and reply in its thread.";

export const BRIEF = [
  "This work was open while a thread was free, so the system started you on it. Nobody has written you a brief: your rows below are data and say where the work is.",
  "Read each row's note first (for mail or a comment, its own thread), and look for a pull request or a branch that already does it. If the answer is already there, or it asks nothing of your bot, say so in your report with the link and stop.",
  "Otherwise do the next step yourself, all of it: for a project, its next unbuilt change, up to an open pull request with its checks followed; for a lifecycle step, the step and its row; for an ask, the work it asks for and a reply in its thread.",
  "If someone put it on hold, or it needs a person's yes, a date or documented external dependency first, don't work around that: report exactly what it waits on and until when. Don't only report its status.",
].join(" ");

/**
 * The threads to start for the bot: `[{ size, name, about, brief, keys, starts }]`, most urgent first, as many as are
 * free. Rows of one project go to one thread, and `{ to, brief, keys, starts }` first, for a thread already on it. `started` is when each row was last started this way.
 */
export function picksOf(snapshot, started = {}, now = Date.now()) {
  const recent = Object.keys(started).filter((start) => now - started[start] < AGAIN_MS);
  const again = (row) => recent.includes(startOf(row)) || recent.filter((each) => idOf(each) === idOf(startOf(row))).length >= MAX_STARTS;
  const joins = Map.groupBy(joinable(snapshot).filter((row) => !again(row)), (row) => row.with);
  const groups = new Map();
  let quick = 0;
  for (const row of startable(snapshot)) {
    if (again(row)) continue;
    // Mail and comments about no project share a thread: one each was over in minutes (Seyi, 2026-12-26).
    const small = process.env.THREAD_MORE !== "0" && ["mail", "comment"].includes(row.kind) && !row.step;
    const at = projectOf(row.note) ?? (small ? `quick ${Math.floor(quick++ / QUICK_ROWS)}` : row.key);
    if (!groups.has(at)) {
      if (groups.size >= snapshot.free) continue;
      groups.set(at, []);
    }
    groups.get(at).push(row);
  }
  const sizes = ["small", "medium", "large"];
  return [...[...joins].map(([to, rows]) => ({ to, brief: [JOINED, ...rows.filter((row) => row.remains).map((row) => row.remains)].join("\n\n"), keys: rows.map((row) => row.key), starts: rows.map(startOf) })),
    ...[...groups.values()].map((rows) => ({
    size: sizes[Math.max(...rows.map((row) => sizes.indexOf(sizeOf(row))))], name: nameOf(rows[0]).slice(0, 80),
    about: `Started by the system because it was left while a thread was free: ${rows[0].note ?? rows[0].name ?? ""}`,
    brief: [BRIEF, ...rows.filter((row) => row.remains).map((row) => row.remains)].join("\n\n"), keys: rows.map((row) => row.key), starts: rows.map(startOf),
  }))];
}

/** When each row was last started for the bot, kept with the coordinator's session so a later run knows too. */
export function startsIn(home, now = Date.now()) {
  const kept = read(join(home, "started.json"));
  return Object.fromEntries(Object.entries(kept && typeof kept === "object" ? kept : {}).filter(([, at]) => Number.isFinite(at) && now - at < AGAIN_MS));
}
export function saveStarts(home, started) {
  const file = join(home, "started.json");
  writeFileSync(file + ".tmp", JSON.stringify(started), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

/**
 * Starts them through the ledger, one at a time, so every limit it has still holds: `{ threads, added, refused }`, `added` the rows given to running threads. `run(args)`
 * is one `work` command, `{ ok, out }`. A row that moved on meanwhile is skipped; two refusals in a row are a full box.
 */
export async function startPicks(picks, run, started, now = Date.now()) {
  const threads = [];
  let refused = 0, added = 0;
  for (const { to, size, name, about, brief, keys, starts } of picks) {
    if (to) {
      // Refused, it is full or has just ended: its rows wait until it is settled, and are not held back after that.
      if ((await run(["add", to, brief, ...keys])).ok) for (const each of starts) { started[each] = now; added += 1; }
      continue;
    }
    const start = (each) => run(["thread", each, name, brief, "about=" + about, ...keys]);
    let result = await start(size);
    // Late in a run the ledger takes no large thread, and still takes a medium one.
    if (!result.ok && size === "large") result = await start("medium");
    if (!result.ok) {
      refused += 1;
      if (refused === 2) break;
      continue;
    }
    refused = 0;
    for (const each of starts) started[each] = now;
    let id = null;
    try { id = JSON.parse(result.out).dispatched[0]; } catch { /* the next snapshot lists it */ }
    threads.push({ id: id === null ? "a thread" : "t-" + id, name });
  }
  return { threads, added, refused: refused > 0 };
}
