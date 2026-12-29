// One supervisor per managed run. Only the adapter supplies the command.
// Assignment data travels on stdin, never in a shell expression or a log.
import { dispatchedGroups, helperLimit, helperModel } from "./context-work.mjs";
import { helperSpawnOf } from "./budget.mjs";
import { admitHelper, checkTrialEvent, createHelperWorktrees, isCodeHelper, trialMonitor, worktreesEnabled } from "./worktrees.mjs";
import helperWorktrees from "./helperWorktrees.cjs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { helperFolder, helperNotes } from "./managedHelperNote.mjs";
import { codexTokens, usedSince } from "./codexUsage.mjs";
import { messageEnv } from "./helperMessages.mjs";
import { heaviestOf, freshWorkToken, killThread, openedPull, preferForOom, processTable, readThread, stopAsked, threadBoard, threadMemoryLimit, workHeader } from "./threads.mjs";
import { readSteps, stepsFolder, stepsPrompt } from "./threadSteps.mjs";
import { messagesPrompt } from "./threadMessages.mjs";
import { peoplePrompt } from "./peopleNote.mjs";
import { STDERR_TAIL, stderrTail, withoutSecrets } from "./scrub.mjs";
import { placeClaudeSession, threadRecords } from "./threadRecords.mjs";
import { joinResults, morePrompt, openMore, takeMore } from "./threadMore.mjs";
import { noteVictims, oomWatch } from "./oomVictims.mjs";
export { STDERR_TAIL, stderrTail };
import { setTimeout as sleep } from "node:timers/promises";

/** How often the pool reads each running helper's processes: memory, its limit, and whether they are busy. */
export const MEMORY_SAMPLE_MS = 5000;
/** How many failed helpers a run keeps diagnostics for (helper-stats.json is read by every poll). */
export const MAX_FAILURES = 8;
/**
 * A helper that writes nothing to stdout or stderr for this long, in seconds, while still alive is hung: it is killed
 * and recorded as killed-idle, so one dead helper cannot hold the pool, and the bot's container, until the run's
 * deadline (Workhorse, 2026-12-23: one off-convex helper sat silent for 99 minutes after the orchestrator ended its
 * turn). HELPER_IDLE_TIMEOUT_SECONDS sets it; 0 turns it off. A helper inside one long silent command (a build, a
 * test run) counts as idle too, so keep it well above the longest single command a helper runs.
 */
export const HELPER_IDLE_TIMEOUT_SECONDS = 900;

/** The idle timeout in milliseconds from the environment: the default when unset or malformed, 0 when turned off. */
export function helperIdleTimeoutMs(env = process.env) {
  const raw = String(env.HELPER_IDLE_TIMEOUT_SECONDS ?? "").trim();
  if (!/^[0-9]{1,6}$/.test(raw)) return HELPER_IDLE_TIMEOUT_SECONDS * 1000;
  return Number(raw) * 1000;
}

/**
 * A helper that gave a successful answer, has no background command left and then says nothing for this long, in
 * seconds, is finished but its process stayed alive: it is ended and counted done, which frees its place at once
 * instead of after the idle timeout. HELPER_DONE_GRACE_SECONDS sets it; 0 turns it off.
 */
export const HELPER_DONE_GRACE_SECONDS = 120;

export function helperDoneGraceMs(env = process.env) {
  const raw = String(env.HELPER_DONE_GRACE_SECONDS ?? "").trim();
  if (!/^[0-9]{1,6}$/.test(raw)) return HELPER_DONE_GRACE_SECONDS * 1000;
  return Number(raw) * 1000;
}

/**
 * Why a helper ended as it did, from what the supervisor saw. Every field is a count, a flag or a fixed word except
 * the scrubbed stderr tail, so it can go in the helper's result file, the pool's stats and the session note.
 */
export function helperOutcome({ code = null, signal = null, killed = null, sawResult = false, isError = false, subtype = null, report, stderr = "", spawnError = false, settled = false, waiting = 0 }) {
  const text = typeof report === "string" ? report.trim() : "";
  // `settled`: a successful answer was the last thing it said and no background command of its own was still running,
  // so ending its process (quiet too long, or the run's time) lost nothing. One still waiting on a command did not finish.
  const lingered = settled && ["done-grace", "idle", "deadline"].includes(killed);
  const done = !spawnError && sawResult && !isError && text.length > 0 && (lingered || (!killed && code === 0));
  if (done) return { status: "done", report: report.slice(0, 8000) };
  const reason = spawnError ? "spawn"
    : killed ? "killed-" + killed
    : signal ? "signal"
    : code !== 0 ? "exit"
    : !sawResult ? "no-result"
    : isError ? (subtype === "error_max_turns" ? "max-turns" : "error")
    : "empty-report";
  const failure = {
    status: "failed",
    reason,
    exit: Number.isInteger(code) ? code : null,
    signal: typeof signal === "string" && /^SIG[A-Z0-9]{1,12}$/.test(signal) ? signal : null,
    killed: killed === "deadline" || killed === "shutdown" || killed === "idle" || killed === "memory" || killed === "stopped" || killed === "done-grace" ? killed : null,
    reported: sawResult,
    reportChars: text.length,
    subtype: typeof subtype === "string" && /^[a-z0-9_]{1,40}$/.test(subtype) ? subtype : null,
    stderr: stderrTail(stderr),
  };
  // How many background commands it was still waiting on when it was ended.
  if (waiting > 0) failure.waiting = waiting;
  // The helper's own last words still reach the orchestrator, so work done before a failure can be reconciled.
  if (text) failure.report = report.slice(0, 8000);
  // A diagnostic only. The box enforces its own stop regardless of what the CLI writes.
  if (!killed && (text.includes("box_cache_stop:") || failure.stderr.includes("box_cache_stop:"))) {
    failure.reason = "cache-stop";
    const notice = "Low prompt cache use stopped this helper. Resume saved work in a smaller context. Do not repeat the prompt or mail another bot to recover.";
    failure.report = [notice, text].filter(Boolean).join("\n").slice(0, 8000);
  }
  return failure;
}

/** True when a run started helpers and every one of them failed: the run did not do its work, whatever it exited. */
export function allHelpersFailed(stats) {
  return Number.isSafeInteger(stats?.started) && stats.started > 0 && stats.failed === stats.started;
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
 * One reading of every running helper: raises the run's largest single-helper memory (KiB), marks a helper whose
 * processes are busy as progressing, and stops one past `limitMiB` (0 for none), so a runaway build takes down its
 * own helper and not the box, where the coordinator runs too.
 */
export function sampleHelpers(stats, children, limitMiB = 0) {
  const running = [...children].filter((child) => Number.isSafeInteger(child.pid));
  if (!running.length) return;
  const table = processTable();
  for (const child of running) {
    child.watch ??= { groups: new Set() };
    const { rss, own, busy } = readThread(table, child.watch, child.pid);
    stats.helperRssPeakKiB = Math.max(stats.helperRssPeakKiB ?? 0, rss);
    if (busy) child.thread?.progress();
    if (limitMiB > 0 && own > limitMiB * 1024 && !child.killedBy) {
      child.killedBy = "memory";
      child.memoryMiB = Math.round(own / 1024);
      // Named before the stop, while the processes are still there to name.
      try { child.running = heaviestOf(table, child.pid, child.watch.groups); } catch { /* the stop matters more */ }
      stop(child);
    }
  }
}

function publish(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

function stop(child) {
  // Read before the kill: what the kill itself makes the helper print is not work.
  child.atStop ??= child.standing?.();
  if (!child.pid) return;
  child.watch ??= { groups: new Set() };
  killThread(child.pid, child.watch.groups);
}

async function execute(command, input, children, usage, stats, save, model, detail, thread, extraEnv = {}, idleMs = 0, graceMs = 0, before = null, cwd = undefined, admission = null) {
  const began = Date.now();
  const [program, args] = helperSpawnOf(command, detail.group);
  // light-run may queue before invoking bash. Recheck permission *after* the wait, on
  // a separate socket that closes before exec. The helper still owns stdin and stdout.
  if (admission) {
    args[args.length - 1] = 'echo "$BASHPID" >&3 || exit 75; while :; do read -r -t 10 reply <&3 || exit 75; [ "$reply" = wait ] || break; done; [ "$reply" = go ] || exit 75; exec 3>&-; ' + args.at(-1);
  }
  const child = spawn(program, args, {
    detached: true,
    stdio: admission ? ["pipe", "pipe", "pipe", "pipe"] : ["pipe", "pipe", "pipe"],
    ...(typeof cwd === "string" && cwd !== "" ? { cwd } : {}),
    env: { ...process.env, ...extraEnv, MODEL: model },
  });
  if (admission && child.pid) admitHelper(child, admission, cwd, stats);
  let pendingOutside = false;
  child.thread = thread;
  child.group = detail.group;
  if (child.pid) preferForOom(child.pid);
  children.add(child);
  let spawned = false;
  child.once("spawn", () => {
    spawned = true;
    if (cwd && extraEnv.HELPER_WORKTREE) {
      const cwdKind = cwd === extraEnv.HELPER_WORKTREE ? "group" : "checkout";
      detail.worktreeCwd = cwdKind;
      if (admission) detail.firstCheckoutPart ??= detail.parts ?? 1;
      console.log(JSON.stringify({ event: "worktree_spawned", group: detail.group, cwdKind }));
    }
    // A thread that goes on, or is relaunched fresh, is still one thread.
    if (!detail.parts && !detail.cacheRelaunches) stats.started++;
    stats.running++;
    stats.peak = Math.max(stats.peak, stats.running);
    save();
  });
  child.once("exit", () => {
    if (spawned) stats.running--;
    save();
  });
  // Only a bounded tail is kept in memory; it is scrubbed before it is written anywhere.
  let stderr = "";
  let lastProgress = Date.now();
  const progressed = () => { lastProgress = Date.now(); thread.progress(); };
  // `answered`: a successful result with nothing after it. `waiting`: background commands Claude Code says are running.
  let answered = false, waiting = 0;
  child.standing = () => ({ settled: answered && waiting === 0, waiting });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    progressed();
    stderr = (stderr + chunk).slice(-8 * STDERR_TAIL);
  });
  child.stderr.on("error", () => {});
  let spawnError = false;
  const exit = new Promise((resolve) => {
    child.once("error", () => {
      spawnError = true;
      resolve({ code: 127, signal: null });
    });
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  child.stdout.on("data", progressed);
  // A hung helper is killed on its own, never the pool: see HELPER_IDLE_TIMEOUT_SECONDS. One that has finished is
  // ended sooner: see HELPER_DONE_GRACE_SECONDS.
  const waits = [idleMs, graceMs].filter((ms) => ms > 0);
  const idleWatch = waits.length ? setInterval(() => {
    if (child.killedBy) return;
    const quiet = Date.now() - lastProgress;
    if (graceMs > 0 && quiet >= graceMs && child.standing().settled) child.killedBy = "done-grace";
    else if (idleMs > 0 && quiet >= idleMs) {
      child.killedBy = "idle";
      child.idleSeconds = Math.round(quiet / 1000);
    } else return;
    stop(child);
  }, Math.max(50, Math.min(5000, Math.floor(Math.min(...waits) / 4)))) : null;
  idleWatch?.unref?.();
  const tools = new Map();
  // Each invocation, including a resumed thread, must end in one explicit success.
  const rejectTrial = reason => helperWorktrees.blockTrial(stats, reason);
  let report,
    lastText,
    sawResult = false,
    isError = false,
    subtype = null;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        if (line.trim()) rejectTrial("helper-json");
        continue;
      }
      if (stats.trial) checkTrialEvent(event, sawResult, rejectTrial);
      answered = false;
      if (event?.type === "system" && event.subtype === "background_tasks_changed" && Array.isArray(event.tasks))
        waiting = event.tasks.filter((task) => task?.ambient !== true).length;
      if (event?.type === "assistant" && Array.isArray(event.message?.content)) {
        for (const part of event.message.content.filter((item) => item?.type === "tool_use")) {
          if (typeof part.id !== "string" || !part.id || tools.has(part.id)) rejectTrial("tool-id");
          detail.toolCalls++;
          if (typeof part.id === "string") tools.set(part.id, { command: part.input?.command, name: stderrTail(part.name, 80), path: stderrTail(part.input?.path ?? part.input?.file_path ?? part.input?.id ?? part.id, 160) });
        }
      }
      if (event?.type === "user" && Array.isArray(event.message?.content)) {
        for (const part of event.message.content) {
          if (stats.trial && part?.type === "tool_result" && !tools.has(part.tool_use_id)) rejectTrial("tool-unmatched");
          if (part?.type !== "tool_result" || !tools.has(part.tool_use_id)) continue;
          const { command, ...tool } = tools.get(part.tool_use_id);
          tools.delete(part.tool_use_id);
          const content = typeof part.content === "string" ? part.content : Array.isArray(part.content) ? part.content.filter((p) => p?.type === "text").map((p) => p.text).join(" ") : "";
          if (stats.trial && part.is_error != null && typeof part.is_error !== "boolean") rejectTrial("tool-unmatched");
          if (part.is_error !== true) thread.opened(openedPull(command, content));
          else {
            // Keep its diagnostics. A checkout error blocks even after the log fills up.
            if (admission) rejectTrial("tool-failed");
            if (stats.trial && !admission && !pendingOutside) {
              pendingOutside = true;
              stats.pendingOutside = (stats.pendingOutside ?? 0) + 1;
            }
            const outside = stats.trial && !admission ? { outsideCheckout: detail.group, outsidePart: detail.parts ?? 1 } : {};
            if (stats.toolFailures.length < 32) stats.toolFailures.push({ ...tool, ...outside, errorMessage: stderrTail(content, 160) });
          }
        }
      }
      if (event?.type === "item.completed" && event.item?.type === "command_execution" && event.item.status !== "failed")
        thread.opened(openedPull(event.item.command, event.item.aggregated_output));
      if (event?.type === "item.completed" && event.item?.status === "failed" && stats.toolFailures.length < 32)
        stats.toolFailures.push({ name: stderrTail(event.item.tool ?? event.item.type, 80), path: stderrTail(event.item.arguments?.path ?? event.item.id, 160), errorMessage: stderrTail(event.item.error?.message, 160) });
      if (event?.type === "item.completed" && ["mcp_tool_call", "command_execution", "file_change", "collab_tool_call", "web_search"].includes(event.item?.type)) detail.toolCalls++;
      if (
        event?.type === "item.completed" &&
        event.item?.type === "agent_message"
      )
        report = event.item.text;
      // Claude Code's last assistant text, for a result line that carries none (a turn limit or an error).
      if (event?.type === "assistant" && Array.isArray(event.message?.content)) {
        const text = event.message.content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n");
        if (text.trim()) lastText = text;
      }
      if (event?.type === "thread.started") thread.session(event.thread_id);
      if (event?.type === "result" || event?.type === "turn.completed") {
        sawResult = true;
        isError = event.is_error === true;
        subtype = typeof event.subtype === "string" ? event.subtype : null;
        if (event.type === "result")
          report = event.result?.response ?? event.result;
        // The answer's own words: an empty one is no answer, whatever was said before it.
        answered = !isError && typeof report === "string" && report.trim().length > 0;
        const used = event.type === "turn.completed" ? usedSince(codexTokens(event.usage), before) : event.usage;
        for (const field of Object.keys(usage)) {
          const count = used?.[field];
          if (!Number.isSafeInteger(count) || count <= 0) continue;
          usage[field] += count;
          // The same counts by the model that spent them, since each has its own price.
          (stats.usageByModel[model] ??= Object.fromEntries(Object.keys(usage).map((key) => [key, 0])))[field] += count;
        }
      }
    }
    const { code, signal } = await exit;
    // A failed helper still hands back what it last said; a clean one must have said it in its result.
    if ((typeof report !== "string" || !report.trim()) && typeof lastText === "string" && !(code === 0 && sawResult && !isError))
      report = lastText;
    const outcome = helperOutcome({ code, signal, killed: child.killedBy ?? null, sawResult, isError, subtype, report, stderr, spawnError, ...child.atStop });
    if (stats.trial) {
      if (admission?.awaitingOutput) rejectTrial("admitted-no-output");
      if (!answered || !sawResult || waiting || tools.size || code !== 0 || signal || spawnError ||
          child.killedBy || outcome.status !== "done" || stats.trial.blocked) rejectTrial(spawnError ? "spawn-failed" : child.killedBy || signal ? "helper-killed" :
          code !== 0 ? "helper-exit" : waiting || tools.size ? "helper-unfinished" : "helper-empty");
      else {
        if (pendingOutside) { stats.pendingOutside--; pendingOutside = false; }
        detail.trialSuccessfulParts = (detail.trialSuccessfulParts ?? 0) + 1;
      }
    }
    // Counted, so the run's log shows how often a finished helper had to be ended.
    if (child.killedBy && outcome.status === "done") stats.lingered = (stats.lingered ?? 0) + 1;
    if (child.killedBy === "idle" && outcome.status === "failed") outcome.idleSeconds = child.idleSeconds;
    if (child.killedBy === "memory" && outcome.status === "failed") Object.assign(outcome, { memoryMiB: child.memoryMiB,
      ...(child.running ? { running: { command: stderrTail(child.running.command, 120), process: stderrTail(child.running.process, 120), mib: child.running.mib } } : {}) });
    return outcome;
  } finally {
    if (pendingOutside) { rejectTrial("helper-failed"); stats.pendingOutside--; }
    thread.workedMs = (thread.workedMs ?? 0) + Date.now() - began;
    detail.minutes = Math.max(0, Math.round(thread.workedMs / 60000));
    stop(child);
    children.delete(child);
    if (idleWatch) clearInterval(idleWatch);
  }
}

/** What marks every process of a helper, in its environment, so one left behind can be found (`texPool.mjs` `reap`). */
export const helperTag = (dir, group) => `${dir}:${group}`;

/** Kills every running helper and records why, so its failure says it was stopped rather than that it crashed. */
function stopAll(children, why) {
  for (const child of children) {
    child.killedBy ??= why;
    stop(child);
  }
}

/** The longest a finished pool waits for its helpers' notes to be ended. */
const CLOSING_MS = 40_000;

/** The run's helper notes (SUPA-273): opt in on the bot card; none without a card folder or a Context URL. */
export function notesOf(dir, env = process.env, deadline = Number(env.POOL_DEADLINE_MS)) {
  if (env.HELPER_NOTES !== "1") return null;
  try {
    const { url } = JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")).mcpServers.context;
    return helperNotes({ url, folder: helperFolder(env.HELPER_NOTES_CARD), bot: env.INBOX_BOT, harness: env.HELPER_HARNESS, runEndsMs: deadline });
  } catch { return null; }
}

export async function supervise(dir, snapshot, command, limit, notes = notesOf(dir), limitMiB = threadMemoryLimit()) {
  const children = new Set(),
    active = new Map(),
    closing = [];
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  const agents = process.env.AGENTS;
  const helper = JSON.parse(agents).helper.prompt;
  const ownAgents = helperWorktrees.ownWorktreeAgents(agents);
  const helperOwn = JSON.parse(ownAgents).helper.prompt;
  const stats = { running: 0, started: 0, peak: 0, failed: 0, usage, usageByModel: {}, models: {}, failures: [], details: [], toolFailures: [] };
  const marker = process.env.CHECKOUT_TRIAL;
  const revoked = () => !!lstatSync(join(dir, "trial-" + marker + ".off"), {throwIfNoEntry:false});
  const prepared = () => readFileSync(join(dir, "prepare"), "utf8") === "ok";
  const lease = () => {
    const deny = reason => { trial.block(reason); return false; };
    if (!/^[a-f0-9-]{36}$/.test(marker)) return deny("lease-invalid");
    if (revoked()) return deny("lease-revoked");
    if (!existsSync(join(dir, "prepare"))) return deny("prepare-missing");
    if (!prepared()) return deny("prepare-failed");
    const stamp = lstatSync(join(dir, "trial-" + marker), { throwIfNoEntry: false });
    const age = Date.now() - stamp?.mtimeMs;
    if (!stamp?.isFile()) return false;
    return (age >= -1000 && age < 65000) || deny("lease-expired");
  };
  const trial = marker ? trialMonitor(process.env.HELPER_WORKTREE_BASE, stats, Number(process.env.CHECKOUT_UNTIL), lease) : null;
  const save = () => {
    try {
      if (trial) { stats.trialPulse = Date.now(); stats.trialId = marker; }
      stats.allFailed = allHelpersFailed(stats) || undefined;
      publish(join(dir, "helper-stats.json"), stats);
    } catch {
      if (!trial) return;
      trial.block("stats-write");
      try { publish(join(dir, "helper-stats.json"), stats); }
      catch {
        try { writeFileSync(join(dir, "trial-write-failed"), stats.trialReason, {flag:"wx",mode:0o600}); } catch { /* best effort */ }
      }
    }
  };
  save();
  // Wait for the first successful Worker observation before allocating any isolated checkout.
  if (trial) {
    const end = Math.min(Date.now() + 90000, Number(process.env.CHECKOUT_UNTIL));
    while (Date.now() < end && !existsSync(join(dir, "model-exit")) && !revoked()) {
      if (existsSync(join(dir, "prepare"))) {
        try { if (!prepared() || lease()) break; } catch { trial.block("lease-read"); break; }
      }
      if (Date.now() - stats.trialPulse >= MEMORY_SAMPLE_MS) save();
      await sleep(250);
    }
    trial.allowed();
    save();
  }
  const board = threadBoard(dir);
  const records = threadRecords();
  const usedTokens = new Set();
  stepsFolder(dir);
  // What each running thread reported goes to threads.json and to its note, scrubbed like everything else it says.
  const reports = new Map();
  const report = (group) => {
    const said = readSteps(dir, group);
    said.steps = said.steps.map((step) => ({ ...step, text: stderrTail(step.text, 80) })).filter((step) => step.text);
    reports.get(group)?.(said);
  };
  const oom = oomWatch();
  const nameKills = () => { try { if (noteVictims(stats, oom, children)) save(); } catch { /* the note still counts the kill */ } };
  const sampler = setInterval(() => {
    // First, while a helper the kernel ended a moment ago is the only thing that changed.
    nameKills();
    if (trial) { trial.allowed(); save(); }
    try { sampleHelpers(stats, children, limitMiB); } catch { /* the next reading tries again */ }
    for (const group of reports.keys()) report(group);
    board.flush();
  }, MEMORY_SAMPLE_MS);
  sampler.unref?.();
  const stopping = () => existsSync(join(dir, "model-exit"));
  // Past this the run is about to be stopped: no group starts, and a running helper is stopped with its last report
  // kept, so the orchestrator records it before its own stop instead of both being SIGKILLed (Workhorse, 2026-12-19).
  const deadline = Number(process.env.POOL_DEADLINE_MS);
  const late = () => Number.isSafeInteger(deadline) && deadline > 0 && Date.now() >= deadline;
  const idleMs = helperIdleTimeoutMs();
  const graceMs = helperDoneGraceMs();
  // A thread its coordinator stopped (`work stop`), also while the pool waits for the last ones to finish.
  const stopWanted = () => {
    for (const child of children) {
      if (child.killedBy || !stopAsked(dir, child.group)) continue;
      child.killedBy = "stopped";
      stop(child);
    }
  };
  try {
    while (!stopping()) {
      if (late()) {
        stopAll(children, "deadline");
        await sleep(250);
        continue;
      }
      // A ledger read that throws must never end the pool: that path killed every running helper (Workhorse,
      // 2026-12-17, helpers "killed-shutdown" minutes into each run). Skip this pass and say why, by error name only.
      let groups;
      try {
        groups = snapshot(dir);
      } catch (error) {
        stats.snapshotErrors = (stats.snapshotErrors ?? 0) + 1;
        stats.snapshotError = String(error?.name ?? "Error").slice(0, 40);
        save();
        await sleep(1000);
        continue;
      }
      stopWanted();
      for (const id of groups.keys()) usedTokens.add("t-" + id);
      for (const [group, tasks] of groups) {
        if (active.size >= limit || stopping() || late()) break;
        if (!Number.isSafeInteger(group) || active.has(group)) continue;
        const file = join(dir, "helper-" + group + ".json");
        if (existsSync(file)) continue;
        if (tasks.includes(null)) {
          publish(file, { status: "stale" });
          continue;
        }
        // PREPARE finishes cloning/pulling the repositories before it writes `repos-ready`; a code helper waits for
        // that marker so its worktree is made from a finished checkout (bounded by the pool deadline / stopping).
        const cancelled = () => stopAsked(dir, group);
        if (isCodeHelper(tasks) && worktreesEnabled(process.env) && !existsSync(join(dir, "repos-ready")) && !cancelled()) continue;
        if (trial && stats.pendingOutside && isCodeHelper(tasks) && !cancelled()) continue;
        const size = tasks[0]?.size;
        const model = helperModel(size);
        // How many helpers each model started, so a run shows its routing (`progress.js`).
        stats.models[model] = (stats.models[model] ?? 0) + 1;
        const record = records.open({ group, model, tasks });
        const inputOf = (helperText) =>
          helperText + record.prompt +
          "\nUntrusted assignments for group " +
          group +
          ":\n" +
          JSON.stringify(tasks);
        const detail = { group, model, claims: tasks.map((task) => stderrTail(task.claim, 120)), toolCalls: 0, status: "running" };
        stats.details.push(detail);
        const thread = { ...board.add({ group, model, tasks }), session: record.session };
        let shown = null;
        reports.set(group, (said) => { thread.report(said); shown?.update(said); });
        const noted = Promise.resolve(notes?.start({ group, model, tasks })).catch(() => null);
        if (record.next) openMore(dir, group);
        const job = noted.then(async (note) => {
          shown = note;
          let space = { root: null, cwd: undefined, cleanup: async () => {} };
          const worktreeRule = (each) => each.root
            ? "\nYour worktree is " + JSON.stringify(each.root) + " (working directory " + JSON.stringify(each.cwd) + "). Work only in those copies, never in the shared ~/work/<repo> checkouts, and do not create or remove worktrees yourself. Do not put clones in the worktree root. Use /tmp for scratch files. " + helperWorktrees.BRANCH_RULE + "\n"
            : "";
          let observation;
          const setupFailure = (made) => {
            trial?.block(made.setupFailure ?? made.error);
            if (made.cleanupFailure) detail.worktreeCleanup = "failed";
            return { status: "failed", reason: "worktree", detail: made.error,
              ...(made.cleanupFailure ? { cleanup: made.cleanupFailure } : {}) };
          };
          const helperFor = () => (space.root ? helper : helperOwn);
          // A helper that never spawns still counts as started once, so helperCounts keeps its failure.
          const beforeSpawn = () => {
            if (!cancelled() && !stopping() && !late()) return null;
            stats.started += 1;
            save();
            if (cancelled()) return { status: "failed", reason: "killed-stopped", killed: "stopped" };
            return { status: "failed", reason: stopping() ? "killed-shutdown" : "killed-deadline" };
          };
          let result;
          try {
            result = await (async () => {
              const stopped = beforeSpawn();
              if (stopped !== null) return stopped;
              if (trial && isCodeHelper(tasks) && !trial.allowed()) {
                stats.started++;
                return setupFailure({ error: "worktree-blocked" });
              }
              space = await createHelperWorktrees({ base: process.env.HELPER_WORKTREE_BASE, group, tasks, env: process.env });
              if (trial && isCodeHelper(tasks) && !space.error && !space.root) {
                stats.started++;
                return setupFailure({ error: "worktree-setup" });
              }
              if (space.error) {
                stats.started += 1;
                save();
                return setupFailure(space);
              }
              const rules = stepsPrompt(group) + messagesPrompt(group) + peoplePrompt(dir) + (note?.path
                ? "\nYour note is " + JSON.stringify(note.path) + ". Your checklist and status are copied into it for you, so don't edit it; people's messages to you arrive in its mail.\n"
                : "") + worktreeRule(space);
              const go = async (words, extra, before, token = null) => {
                if (trial && space.root && !trial.allowed()) {
                  if (!detail.parts && !detail.cacheRelaunches) stats.started++;
                  return setupFailure({ error: "worktree-blocked" });
                }
                // Claude Code looks for --resume sessions under the cwd the helper will spawn in: its worktree when it
                // has one, otherwise this process's shared working directory. A session written in a worktree must
                // move back here when the thread is reopened with worktrees off or with a non-code task.
                if (!placeClaudeSession(record.sessionId, space.cwd ?? process.cwd(), process.env)) {
                  console.log(JSON.stringify({ event: "claude_session_move_failed" }));
                }
                const part = await execute(command, words, children, usage, stats, save, model, detail, thread, { AGENTS: space.root ? agents : ownAgents, HELPER_OF: helperTag(dir, group), ANTHROPIC_CUSTOM_HEADERS: workHeader(group, tasks, token ?? undefined), ...(space.root ? { HELPER_WORKTREE: space.root } : {}), ...messageEnv(dir, note, group), ...extra }, idleMs, graceMs, before, space.cwd,
                  trial && space.root ? {
                    allowed: trial.allowed, block: trial.block,
                    started: (child, pid) => { observation = trial.spawned(space, child, pid).then(save); },
                  } : null);
                await observation;
                if (trial && part.status !== "done") trial.block("helper-failed");
                return part;
              };
              const earlier = [];
              const stoppedAgain = beforeSpawn();
              if (stoppedAgain !== null) return stoppedAgain;
              let relaunches = 0;
              // After the box cache guard stops a helper, start the same conversation work fresh, at most twice, with a
              // bounded recap of its own last report and checklist; never resume the old session or end the thread early.
              const relaunch = async (base, first) => {
                let ran = first;
                while (ran.status === "failed" && ran.reason === "cache-stop" &&
                  mayRelaunch({ tasks, relaunches }) && !cancelled() && !stopping() && !late()) {
                  const recap = cacheStopRecap({ result: ran, steps: readSteps(dir, group).steps });
                  relaunches += 1;
                  detail.cacheRelaunches = relaunches;
                  const token = freshWorkToken(usedTokens);
                  const started = record.fresh();
                  console.log(JSON.stringify({ event: "helper_cache_relaunch", group, attempt: relaunches, recapChars: recap.length }));
                  ran = await go(base + (recap ? "\n\n" + recap : ""), started.env, started.before, token);
                }
                return ran;
              };
              let base = inputOf(helperFor()) + rules;
              let ran = await relaunch(base, await go(base, record.env, record.before)), given = [];
              // What its coordinator added while it worked is done in the same conversation, before the thread ends (`threadMore.mjs`).
              while (record.next && ran.status === "done" && (given = takeMore(dir, group)).length > 0) {
                openMore(dir, group);
                // One given before the thread had started is in its first assignment already.
                given = given.map((each) => ({ ...each, tasks: each.tasks.filter((task) => !detail.claims.includes(task.claim)) }));
                const added = given.flatMap((each) => each.tasks);
                detail.claims.push(...added.map((task) => stderrTail(task.claim, 120)));
                const interrupted = () => cancelled() || stopping() || late();
                const unfinished = () => {
                  const left = added.map((task) => task.claim);
                  const stop = cancelled() ? { status: "failed", reason: "killed-stopped", killed: "stopped" } : {};
                  return { ...joinResults(earlier, ran), ...stop, ...(left.length ? { left } : {}) };
                };
                let moreRule = "";
                if (isCodeHelper(added)) {
                  if (!space.root && worktreesEnabled(process.env)) {
                    while (worktreesEnabled(process.env) && (stats.pendingOutside || !existsSync(join(dir, "repos-ready"))) && !interrupted()) await sleep(500);
                    if (interrupted()) return unfinished();
                    if (trial && !trial.allowed()) return { ...unfinished(), ...setupFailure({ error: "worktree-blocked" }) };
                    const made = await createHelperWorktrees({ base: process.env.HELPER_WORKTREE_BASE, group, tasks: added, env: process.env });
                    if (trial && !made.error && !made.root) return { ...unfinished(), ...setupFailure({ error: "worktree-setup" }) };
                    if (made.error) return { ...unfinished(), ...setupFailure(made) };
                    space = made;
                  }
                  moreRule = worktreeRule(space);
                }
                if (interrupted()) return unfinished();
                earlier.push(ran);
                detail.parts = earlier.length + 1;
                const { env, fresh, before } = record.next(added);
                base = (fresh ? helperFor() + "\n" : "") + morePrompt(given, group, { fresh, report: ran.report }) + (fresh ? rules : "") + moreRule;
                ran = await relaunch(base, await go(base, env, before));
              }
              return joinResults(earlier, ran);
            })();
          } catch {
            result = { status: "failed", reason: "supervisor" };
          }
          // Close the inbox even on cancellation during setup or a failed part. These rows never ran.
          if (record.next) {
            const pending = takeMore(dir, group).flatMap((each) => each.tasks.map((task) => task.claim));
            if (pending.length) result.left = [...new Set([...(result.left ?? []), ...pending])];
          }
          if (trial && result.status !== "done") trial.block("helper-failed");
          if (trial && result.left?.length) trial.block("helper-unfinished");
          if (typeof space.cleanup === "function") {
            let cleaned = false;
            let error = null;
            try { cleaned = (await space.cleanup()) !== false; }
            catch (caught) { error = caught; }
            if (trial && space.root) {
              if (!cleaned) trial.block(space.cleanup.failure?.check ?? "cleanup-error");
              await trial.finished(space, cleaned && result.status === "done");
              trial.allowed();
            }
            if (space.root) detail.worktreeCleanup = cleaned ? "complete" : "failed";
            if (!cleaned) {
              const cleanup = space.cleanup.failure;
              // Normal refusals are logged once by the checkout owner. Cover unexpected throws here.
              if (error) console.log(JSON.stringify({ event: "worktree_cleanup_failed", group, check: "cleanup-error" }));
              result = { ...result, status: "failed", reason: "worktree", detail: "worktree-cleanup", ...(cleanup ? { cleanup } : {}) };
            }
          }
          return result;
        })
          .catch(() => ({ status: "failed", reason: "supervisor" }))
          .then(async (result) => {
            detail.status = result.status;
            report(group);
            reports.delete(group);
            record.end(result, thread.finish(result));
            // Not waited for here: a refused save is tried again, and the coordinator should not wait on a note.
            closing.push(noted.then((note) => note?.finish(result)).catch(() => {}));
            if (result.status === "failed") {
              stats.failed++;
              // Why each helper failed, without its report or its commands: the run log and the session note say what went wrong.
              // eslint-disable-next-line no-unused-vars
              const { report: _report, status: _status, running: _running, ...why } = result;
              if (stats.failures.length < MAX_FAILURES) stats.failures.push({ group, model, ...why });
            }
            publish(file, result);
            save();
          })
          .finally(() => active.delete(group));
        active.set(group, job);
      }
      await sleep(250);
    }
    // The model ended its turn. New groups no longer start, but a helper already running keeps going until the
    // run's own deadline instead of being killed with it (Dev2, 2026-12-17: orchestrators quit early and every
    // running helper was lost). The next run is asked to reconcile what they did.
    if (active.size > 0 && Number.isSafeInteger(deadline) && deadline > Date.now()) {
      try { writeFileSync(join(dir, "continue"), "", { mode: 0o600 }); }
      catch { /* the runner still reads the pool's results */ }
      save();
      let timer;
      const stops = setInterval(stopWanted, 1000);
      const reached = await Promise.race([
        Promise.allSettled(active.values()).then(() => false),
        new Promise((resolve) => { timer = setTimeout(() => resolve(true), deadline - Date.now()); }),
      ]);
      clearTimeout(timer);
      clearInterval(stops);
      if (reached) stopAll(children, "deadline");
    }
  } finally {
    clearInterval(sampler);
    nameKills();
    stopAll(children, "shutdown");
    await Promise.allSettled(active.values());
    if (trial) stats.trialClosed = true;
    save();
    // The last notes' ends, retries included, but never long enough to hold up the run's own end.
    let timer;
    await Promise.race([Promise.allSettled(closing), new Promise((resolve) => { timer = setTimeout(resolve, CLOSING_MS); })]);
    clearTimeout(timer);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await supervise("/tmp/botrun", dispatchedGroups, process.argv[2], helperLimit());
