// A bot's threads (its helpers), as one small file in the box and as processes (SUPA-325, lane E).
//
// `/tmp/botrun/threads.json` is what the bot's coordinator and the runner's signals read. `helperPool.mjs` is its only
// writer, by rename, so a reader never sees half a file; nothing here is saved to a Durable Object. Each thread:
//
//   id              "t-<group>", one thread for good: numbers go on across runs (`threadRecords.mjs`)
//   name, task      the name its coordinator gave it, else one from the assignment's note path and step; `task` is that
//                   path, or null when it has no clean one
//   state           working | waiting (on a person) | review (ended with a pull request it opened) | done | failed
//   model, startedAt, lastProgressAt, endedAt (null while it runs), pr ("owner/repo#12" or null)
//   steps           its checklist, [{ text, state: todo | doing | done }] (`threadSteps.mjs`)
//   waits           ended only: what it waits on now, { kind, which } (`waits.mjs`)
//   reason          failed only: helperOutcome's fixed word
//
// An ended thread stays in the file until the run ends. `lastProgressAt` moves on any output or tool call, and while
// the thread's processes use real CPU, so a long silent build is not quiet.
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stderrTail, withoutSecrets } from "./scrub.mjs";

const NOTE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/;
const PULL = /https:\/\/github\.com\/([\w.-]{1,100}\/[\w.-]{1,100})\/pull\/(\d{1,9})\b/;
// Only a command that opens one: a list or a review names other people's pull requests.
const OPENS_PULL = /\bgh\s+pr\s+create\b|\bgh\s+api\b(?=[^\n]*\/pulls(?![/\w?]))(?=[^\n]*(?:\s-[fF]\s|--field|--raw-field|--input|POST))/;

/** Every process's CPU counts as progress past this share of one core, well above a session waiting on its model. */
const BUSY_SHARE = 0.05;
const TICKS_PER_SECOND = 100;

/** The name its coordinator gave it, or "projects/card-lookup/about.md" at step code: "Card lookup (code)". */
export function threadName(tasks) {
  // eslint-disable-next-line no-control-regex
  const given = typeof tasks?.[0]?.name === "string" ? tasks[0].name.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 80) : "";
  if (given) return given;
  const task = (Array.isArray(tasks) ? tasks : []).find((each) => cleanNote(each?.note));
  if (!task) return "Managed work";
  const parts = task.note.split("/");
  const file = parts.pop().replace(/\.[a-z]+$/, "");
  const words = (["about", "brief", "index"].includes(file) && parts.length ? parts.pop() : file).replace(/[-_]+/g, " ").trim();
  const step = typeof task.step === "string" && /^[a-z0-9-]{1,40}$/.test(task.step) ? ` (${task.step})` : "";
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 80) + step;
}

const cleanNote = (note) => typeof note === "string" && NOTE.test(note) && !note.includes("..");

const PROJECT = /(?:^|[\s(`"'[])(?:archive\/)?projects\/(?:backlog\/)?(?!backlog\/)([a-z0-9][a-z0-9-]{0,79})\//g;
const projectsIn = (text) => [...String(text ?? "").matchAll(PROJECT)].map(([, folder]) => folder);

/** A helper work token: the thread's own t-<group>, or a fresh t-<number> for a cache-stop relaunch. */
export const WORK_TOKEN = new RegExp("^t-[1-9][0-9]{0,5}$");

/**
 * The header a helper's requests to its model carry, so what it uses is counted on its projects (`answerCount.js`): the
 * folders of the rows it was given, else those its name, description or brief says. A cache-stop relaunch passes its
 * own `token` so the box cache guard counts and can stop the fresh attempt separately, while the visible thread stays
 * t-<group>.
 */
export function workHeader(group, tasks, token = "t-" + group) {
  const rows = (Array.isArray(tasks) ? tasks : []).filter(Boolean);
  const given = rows.flatMap((each) => projectsIn(each.note));
  const [first] = rows;
  const folders = given.length ? given : projectsIn([first?.name, first?.description, first?.brief].join("\n"));
  return ["x-context-work: " + (WORK_TOKEN.test(token ?? "") ? token : "t-" + group), ...[...new Set(folders)].slice(0, 5)].join(" ");
}

/**
 * A fresh work token for a relaunched helper, distinct from every group and attempt token already taken in this box
 * run. High numbers keep attempt scopes clear of the low group numbers; it scans for the first free one.
 */
export function freshWorkToken(taken) {
  for (let n = 900_000; n <= 999_999; n += 1) {
    const token = "t-" + n;
    if (!taken.has(token)) { taken.add(token); return token; }
  }
  for (let n = 1; n <= 899_999; n += 1) {
    const token = "t-" + n;
    if (!taken.has(token)) { taken.add(token); return token; }
  }
  throw Error("No helper work token left");
}

/** How many fresh-session relaunches a cache-stopped helper gets before today's failure stands. */
export const CACHE_RELAUNCH_CAP = 2;
/** How much run time must remain before a cache-stopped helper is relaunched: 3 minutes. */
export const CACHE_RELAUNCH_MARGIN_MS = 180_000;
/** The most a saved-work recap may add to a fresh helper's prompt, in characters. */
export const RECAP_MAX_CHARS = 8000;
const CACHE_STOP_NOTICE = "Low prompt cache use stopped this helper. Resume saved work in a smaller context. Do not repeat the prompt or mail another bot to recover.";
const CACHE_STOP_DETAIL = /box_cache_stop:[^\n]*?after (\d+) calls \((\d+)% cached in the last ten\)/i;
const CHECK_BEFORE_REPEATING = "Check the working folder, repository and your notes for changes already made before repeating work; do not repeat finished steps.";

/** The run deadline for a helper in ms: the pool's or the task's own (Tex passes helper.deadline), whichever is sooner. */
export function helperDeadline(tasks, env = process.env) {
  const values = [];
  const pool = Number(env.POOL_DEADLINE_MS);
  if (Number.isSafeInteger(pool) && pool > 0) values.push(pool);
  const task = Number(Array.isArray(tasks) ? tasks[0]?.deadline : undefined);
  if (Number.isSafeInteger(task) && task > 0) values.push(task);
  return values.length ? Math.min(...values) : null;
}

/** Whether a cache-stopped helper has room for another fresh attempt: under the cap and above the deadline margin. */
export function mayRelaunch({ tasks, relaunches, now = Date.now(), env = process.env }) {
  if (relaunches >= CACHE_RELAUNCH_CAP) return false;
  const deadline = helperDeadline(tasks, env);
  return deadline !== null && deadline - now > CACHE_RELAUNCH_MARGIN_MS;
}

/**
 * A bounded recap for a fresh session after a cache stop: only this helper's own last report and checklist, plus the
 * fixed stop line and a direction to check what is already done. Whole lines are kept or dropped, never cut mid-line.
 */
export function cacheStopRecap({ result, steps = [], max = RECAP_MAX_CHARS } = {}) {
  const report = withoutSecrets(typeof result?.report === "string" ? result.report : "");
  const stderr = withoutSecrets(typeof result?.stderr === "string" ? result.stderr : "");
  const detail = CACHE_STOP_DETAIL.exec(report) ?? CACHE_STOP_DETAIL.exec(stderr);
  const stop = detail
    ? `Low prompt cache use stopped this helper after ${detail[1]} calls (${detail[2]}% cached in the last ten). You are continuing the same work in a fresh, smaller context.`
    : "Low prompt cache use stopped this helper. You are continuing the same work in a fresh, smaller context.";
  const checklist = (Array.isArray(steps) ? steps : []).slice(0, 12).map((step) => {
    const word = stderrTail(step?.text, 80);
    if (!word) return null;
    return `- [${["todo", "doing", "done"].includes(step?.state) ? step.state : "todo"}] ${word}`;
  }).filter(Boolean);
  const lines = report.split(/\r?\n/).filter((line) => line.trim() && line.trim() !== CACHE_STOP_NOTICE && !/^box_cache_stop:/.test(line.trim()));
  const prefix = [stop, ...(checklist.length ? ["What you already did:", ...checklist] : [])];
  const suffix = [CHECK_BEFORE_REPEATING];
  const join = (all) => all.join("\n");
  if (join([...prefix, ...suffix]).length > max) return "";
  let kept = lines;
  while (kept.length && join([...prefix, "Key lines from your last report:", ...kept, ...suffix]).length > max) kept = kept.slice(0, -1);
  return join([...prefix, ...(kept.length ? ["Key lines from your last report:", ...kept] : []), ...suffix]);
}

/**
 * After the box cache guard stops a helper, start the same conversation work fresh, at most twice, with a bounded
 * recap of its own last report and checklist; never resume the old session or end the thread early.
 */
export async function relaunchCacheStopped({ first, base, group, tasks, go, stopped, recapOf, onAttempt, attempt }) {
  let ran = first, relaunches = 0;
  while (ran.status === "failed" && ran.reason === "cache-stop" && mayRelaunch({ tasks, relaunches }) && !stopped()) {
    const recap = cacheStopRecap({ result: ran, steps: recapOf() });
    relaunches += 1;
    onAttempt(relaunches);
    console.log(JSON.stringify({ event: "helper_cache_relaunch", group, attempt: relaunches, recapChars: recap.length }));
    const next = attempt();
    ran = await go(base + (recap ? "\n\n" + recap : ""), next.env, next.before, next.token);
  }
  return ran;
}

/** The pull request a command opened, "owner/repo#12", from the command and what it printed; null for any other command. */
export function openedPull(command, output) {
  if (typeof command !== "string" || !OPENS_PULL.test(command)) return null;
  const match = PULL.exec(String(output ?? ""));
  return match ? `${match[1]}#${match[2]}` : null;
}

/** Whether the coordinator asked for this thread to stop (`work stop t-3` writes `thread-stop/3`). */
export const stopAsked = (dir, group) => existsSync(join(dir, "thread-stop", String(group)));

/** The run's threads and their file. A failed write never stops a thread: the next one carries the same rows. */
export function threadBoard(dir, now = Date.now) {
  const file = join(dir, "threads.json");
  const threads = [];
  let written = "";
  const flush = () => {
    const text = JSON.stringify({ threads });
    if (text === written) return;
    try {
      // Readable by the bot's group: an Antigravity coordinator runs as another user.
      writeFileSync(file + ".tmp", text, { mode: 0o640 });
      renameSync(file + ".tmp", file);
      written = text;
    } catch { /* reporting only */ }
  };
  flush();
  return {
    flush,
    add({ group, model, tasks }) {
      const at = now();
      const row = {
        id: "t-" + group, name: threadName(tasks), task: tasks.find((task) => cleanNote(task?.note))?.note ?? null,
        state: "working", model: model ?? null, startedAt: at, lastProgressAt: at, endedAt: null, pr: null, steps: [],
      };
      let waits = null; // what it said it waits on, which counts once it has ended
      threads.push(row);
      flush();
      return {
        progress() { row.lastProgressAt = now(); },
        /** What the thread itself last said (`threadSteps.mjs`): its checklist, and whether it waits on a person. */
        report({ steps, state, wait }) {
          if (row.endedAt !== null) return;
          row.steps = steps;
          row.state = state;
          waits = wait ?? null;
        },
        opened(pr) {
          if (!pr || row.pr === pr) return;
          row.pr = pr;
          flush();
        },
        finish(result) {
          row.endedAt = now();
          if (result?.status !== "done") {
            row.state = "failed";
            row.reason = result?.reason ?? "error";
          } else if (row.state !== "waiting") {
            row.state = row.pr ? "review" : "done";
            if (waits) row.waits = waits;
          }
          flush();
          return row;
        },
      };
    },
  };
}

/**
 * Every process now, by pid: name, parent, process group, CPU ticks, resident KiB, and the KiB only it holds (`own`, without
 * the program files several processes share). A process that ends mid-read is skipped.
 */
export function processTable(proc = "/proc") {
  const table = new Map();
  let names;
  try { names = readdirSync(proc); } catch { return table; }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(join(proc, name, "stat"), "utf8");
      // After the command name's closing parenthesis: state, ppid, pgrp, and utime and stime at 11 and 12.
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const status = readFileSync(join(proc, name, "status"), "utf8");
      const kib = (key) => { const match = new RegExp(`^${key}:\\s+(\\d+) kB`, "m").exec(status); return match ? Number(match[1]) : null; };
      const rss = kib("VmRSS") ?? 0;
      const anon = kib("RssAnon");
      table.set(Number(name), {
        name: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")),
        ppid: Number(fields[1]), group: Number(fields[2]), ticks: (Number(fields[11]) || 0) + (Number(fields[12]) || 0),
        rss, own: anon === null ? rss : anon + (kib("RssShmem") ?? 0),
      });
    } catch { /* the process ended */ }
  }
  return table;
}

/**
 * A thread's processes: the one the pool started, everything under it, and everything in a process group it was seen
 * using. Claude Code runs each command in a group of its own, so the first group alone misses every build; a command
 * whose parent has died is still found by its group. `groups` is the thread's own set, kept between calls.
 */
export function threadProcesses(table, root, groups) {
  const children = new Map();
  for (const [pid, { ppid }] of table) children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  const found = new Set();
  const visit = (pid) => {
    if (found.has(pid) || !table.has(pid)) return;
    found.add(pid);
    groups.add(table.get(pid).group);
    for (const child of children.get(pid) ?? []) visit(child);
  };
  groups.add(root);
  visit(root);
  const ours = table.get(process.pid)?.group;
  groups.delete(ours);
  // A process found by its group may have children in groups not seen yet, which `visit` adds; a Set iterates those too.
  for (const group of groups) for (const [pid, each] of table) if (each.group === group) visit(pid);
  groups.delete(ours);
  // A group with nothing left in it is forgotten, so its number, used again by someone else, is never this thread's.
  const live = new Set([...table.values()].map((each) => each.group));
  for (const group of groups) if (!live.has(group)) groups.delete(group);
  return found;
}

/** One reading of a thread's processes: resident and own memory in KiB, and whether they used real CPU since the last. */
export function readThread(table, watch, root, at = Date.now()) {
  let rss = 0, own = 0, used = 0;
  const ticks = new Map();
  for (const pid of threadProcesses(table, root, watch.groups)) {
    const each = table.get(pid);
    rss += each.rss;
    own += each.own;
    ticks.set(pid, each.ticks);
    used += Math.max(0, each.ticks - (watch.ticks?.get(pid) ?? 0));
  }
  const seconds = watch.at === undefined ? 0 : (at - watch.at) / 1000;
  const busy = seconds > 0 && used >= BUSY_SHARE * seconds * TICKS_PER_SECOND;
  watch.ticks = ticks;
  watch.at = at;
  return { rss, own, busy };
}

/** Shells and wrappers that only carry another command. */
const CARRIERS = new Set(["bash", "sh", "dash", "env", "timeout", "nice", "sudo", "heavy-lock.sh"]);

/** A process's command in a few words, "tsc --noEmit", or null for a shell that only carries another command. */
export function commandWords(argv) {
  const rest = argv.filter(Boolean);
  const base = (word) => word.split("/").pop();
  if (/^node(js|22)?$/.test(base(rest[0] ?? ""))) {
    const script = rest.findIndex((word, i) => i > 0 && !word.startsWith("-"));
    // `node -e "..."` is named by its program only: the text after it is a whole script.
    if (script < 0 || rest.slice(1, script).some((word) => /^(-e|-p|--eval|--print)$/.test(word))) return "node script";
    rest.splice(0, script);
  }
  if (!rest.length) return null;
  if (CARRIERS.has(base(rest[0])) && !/^[^-].*\.sh$/.test(rest[1] ?? "")) return null;
  const words = [base(rest[0]).replace(/\.[cm]?js$/, ""), ...rest.slice(1, 6)].join(" ").replace(/\s+/g, " ");
  return words.length > 100 ? words.slice(0, 100) + "..." : words;
}

/**
 * What a thread was running, for the coordinator that has to start it again: its largest process, and the command the
 * thread started that process with. Null when only its own session is left to name. The caller scrubs it.
 */
export function heaviestOf(table, root, groups, proc = "/proc") {
  const argv = (pid) => { try { return readFileSync(join(proc, String(pid), "cmdline"), "utf8").split("\0"); } catch { return []; } };
  const pids = [...threadProcesses(table, root, groups)].filter((pid) => table.has(pid)).sort((a, b) => table.get(b).own - table.get(a).own);
  // The session is what the pool started, or that shell's one child; every command it runs is in a group of its own.
  const session = table.get(root)?.group;
  const top = pids.find((pid) => table.get(pid).group !== session);
  if (top === undefined) return null;
  const process_ = commandWords(argv(top)) ?? "a shell";
  let command = process_;
  for (let pid = top, i = 0; i < 64 && table.has(pid) && table.get(pid).group !== session; pid = table.get(pid).ppid, i++) command = commandWords(argv(pid)) ?? command;
  return { command, process: process_, mib: Math.round(table.get(top).own / 1024) };
}

/** Kills every process of a thread, builds included. */
export function killThread(root, groups) {
  const signal = (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* already gone, or another user's */ } };
  // Read before the first kill: a command whose parent is gone can no longer be found from it.
  const pids = Number.isSafeInteger(root) ? threadProcesses(processTable(), root, groups) : [];
  signal(-root);
  for (const pid of pids) signal(pid);
}

/** The box keeps this much for itself, and this much for the coordinator (`heavy-lock.sh` RESERVE and LIGHT_MIB). */
const KEPT_MIB = 1024 + 512;
/**
 * The most one thread may hold. This repository's app typecheck alone peaks at 4.4 GiB in a fresh checkout and its
 * session at 0.5 GiB, so 4 GiB stopped builders doing ordinary work (Anvil and Forge, 2026-12-24).
 */
export const THREAD_MEMORY_MIB = 6144;

/**
 * The most memory one thread may hold, in MiB, or 0 for no limit: 6 GiB, or on a small box what is left beside the
 * coordinator. HELPER_MEMORY_LIMIT=0 turns it off. Antigravity threads run as another user the pool can't stop, so
 * they have none; the kernel still picks them before the coordinator (`preferForOom`).
 */
export function threadMemoryLimit(env = process.env, { meminfo = "/proc/meminfo", cgroup = "/sys/fs/cgroup/memory.max" } = {}) {
  if (env.HELPER_MEMORY_LIMIT === "0" || env.HELPER_HARNESS === "antigravity") return 0;
  const read = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
  const total = Number(/^MemTotal:\s+(\d+) kB/m.exec(read(meminfo))?.[1] ?? 0) / 1024;
  const max = /^\d{1,15}$/.test(read(cgroup).trim()) ? Number(read(cgroup)) / 1048576 : 0;
  const fixed = /^\d+$/.test(env.BOX_MEMORY_MIB ?? "") ? Number(env.BOX_MEMORY_MIB) : 0;
  const box = fixed || Math.min(...[total, max].filter((mib) => mib > 0), Infinity);
  return Math.floor(Math.max(1024, Math.min(THREAD_MEMORY_MIB, box - KEPT_MIB)));
}

/** When the box runs out all at once, the kernel ends a thread's process, never the coordinator. Children inherit it. */
export function preferForOom(pid, proc = "/proc") {
  try { writeFileSync(join(proc, String(pid), "oom_score_adj"), "500"); } catch { /* the limit still holds */ }
}
