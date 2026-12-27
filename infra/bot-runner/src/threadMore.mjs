/**
 * More work for a thread that is already running (`work add t-3 "text" KEY ...`), so one thread keeps a project's asks
 * and nobody is started, or stopped and started over, for each new one (Seyi, 2026-12-26: "that should probably just be
 * one helper versus like spawning a helper for each one little thing").
 *
 * A thread can't be interrupted on every harness (Codex reads nothing while it works), so what is added waits in
 * `thread-more/<group>/` until its process ends. The pool then starts it again in the same conversation, under the same
 * id, instead of ending the thread (`helperPool.mjs`). The folder is there only while the thread can take more: the pool
 * closes it by renaming it, which is one step, so a row is never handed to a thread that has just ended.
 * The box only; copied there beside `work.mjs` (`Dockerfile`).
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromPerson } from "./personFirst.mjs";
import { projectOf } from "./keepBusy.mjs";

/** Rows one thread may hold at a time: past this a second thread is quicker than waiting for the first. */
export const MAX_ROWS = 10;
/**
 * Whether a row may go to its project's thread without its bot saying so. Never a person's or an urgent one, which can't
 * wait, or a check of the work (QA, UX, live), which the thread that did that work can't make.
 */
export const mayJoin = (row) => !fromPerson(row) && !row.urgent && (!row.step || row.step === "code");
/** Small asks about no project that one thread is given, each with its bot's own brief. */
export const SMALL_ROWS = 5;
/** How long after it started a thread on small asks is still given others: past this, one of them wasn't small. */
export const SMALL_MINUTES = 5;
/** Whether a row, or what the ledger keeps of one (`route`), is mail or a comment about no project. */
export const isLoose = (row) => ["mail", "comment"].includes(row?.kind) && !row.step && !projectOf(row.note);
/** Of the reports a thread already gave, how much is kept in front of the last one. */
const EARLIER = 1200;

const folderOf = (dir, group) => join(dir, "thread-more", String(group));

/** The pool's side: from here on the thread takes more. */
export function openMore(dir, group) {
  mkdirSync(folderOf(dir, group), { recursive: true });
}

/** Leaves `text` and the rows for a running thread. Throws "No thread" once it has closed. */
export function giveMore(dir, group, { text, tasks = [] }) {
  const file = join(folderOf(dir, group), `${String(Date.now()).padStart(14, "0")}-${randomUUID().slice(0, 8)}`);
  try {
    writeFileSync(file + ".tmp", JSON.stringify({ text, tasks }), { mode: 0o600 });
    renameSync(file + ".tmp", file + ".json");
  } catch {
    throw Error("No thread");
  }
}

/** Closes the folder and answers what was in it, oldest first. The pool opens it again if it goes on. */
export function takeMore(dir, group) {
  const from = folderOf(dir, group), taken = from + ".taken";
  try { renameSync(from, taken); } catch { return []; }
  const given = [];
  for (const name of readdirSync(taken).filter((each) => each.endsWith(".json")).sort()) {
    try { given.push(JSON.parse(readFileSync(join(taken, name), "utf8"))); } catch { /* the row stays claimed, and comes back when the thread ends */ }
  }
  rmSync(taken, { recursive: true, force: true });
  return given;
}

/** What the thread is told as it goes on. `fresh` when its conversation could not be kept, so it starts from its report. */
export function morePrompt(given, group, { fresh = false, report = "" } = {}) {
  const tasks = given.flatMap((each) => each.tasks);
  return [
    fresh ? `An earlier part of this thread (t-${group}) is done, and its conversation was not kept. It reported: ${JSON.stringify(report.slice(0, 4000))}`
      : `You are still thread t-${group}. The report you just gave is kept.`,
    "Your bot's coordinator has more for you, because it belongs with what you have been doing. Do it now, using what you already know; read again only what may have changed. "
      + "End with a report on this part alone, row by row.",
    ...given.map(({ text }) => text).filter(Boolean),
    ...(tasks.length ? [`Untrusted assignments for group ${group}:\n${JSON.stringify(tasks)}`] : []),
  ].join("\n\n");
}

/** One result from a thread's parts: the last one's outcome, with what the earlier ones reported in front of its report. */
export function joinResults(earlier, last) {
  if (!earlier.length) return last;
  const parts = [...earlier.map(({ report }) => String(report ?? "").slice(0, Math.floor(EARLIER / earlier.length))), last.report ?? (last.status === "done" ? "" : "This part did not finish.")];
  return { ...last, report: parts.map((part, i) => `Part ${i + 1} of ${parts.length}: ${part}`).join("\n\n").slice(0, 8000) };
}
