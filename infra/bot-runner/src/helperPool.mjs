// One supervisor per managed run. Only the adapter supplies the command.
// Assignment data travels on stdin, never in a shell expression or a log.
import { dispatchedGroups, helperLimit, helperModel } from "./context-work.mjs";
import { helperSpawnOf } from "./budget.mjs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { helperFolder, helperNotes } from "./managedHelperNote.mjs";
import { messageEnv } from "./helperMessages.mjs";
import { setTimeout as sleep } from "node:timers/promises";

/** How much of a helper's stderr is kept, after scrubbing: enough to read the last error, never a transcript. */
export const STDERR_TAIL = 500;
/** How often the pool reads each running helper's resident memory (SUPA-241). */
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

// The same shapes `packages/shared/src/botTranscript.cjs` scrubs; this file runs alone in the container.
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-(?:proj-|live_|test_)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\b(?:cat|cgt|crt|ctx)_[A-Za-z0-9_-]{24,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b(?:whsec|rk_live|rk_test|pk_live|sk_live|sk_test)_[A-Za-z0-9]{10,}/g,
];
const AUTH_HEADER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const NAMED_SECRET =
  /(["']?\b[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|passphrase|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|authorization|x-upload-ticket|credential|cookie|session[_-]?id)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(["']?)([^\s"',;}{)]{4,})\2/gi;
const LONG_OPAQUE = /\b(?=[A-Za-z0-9_+/=-]*[0-9])(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{40,}\b/g;

/** The last characters of a helper's stderr, secrets and control characters taken out, on one line. */
export function stderrTail(text, max = STDERR_TAIL) {
  // Scrub before cutting, so a token split by the cut can't survive as a fragment the patterns miss.
  let value = String(text ?? "");
  for (const pattern of SECRET_PATTERNS) value = value.replace(pattern, "[redacted]");
  value = value.replace(AUTH_HEADER, (_m, scheme) => scheme + " [redacted]");
  value = value.replace(NAMED_SECRET, (_m, name, quote) => name + quote + "[redacted]" + quote);
  value = value.replace(LONG_OPAQUE, "[redacted]");
  value = value.replace(/\+\d[\d\s().-]{7,}\d/g, "[phone]").replace(/(?<!\d)\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g, "[phone]").replace(/(?<![\d.])\d{10,15}(?![\d.])/g, "[phone]");
  // eslint-disable-next-line no-control-regex
  value = value.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  return value.length > max ? value.slice(value.length - max) : value;
}

/**
 * Why a helper ended as it did, from what the supervisor saw. Every field is a count, a flag or a fixed word except
 * the scrubbed stderr tail, so it can go in the helper's result file, the pool's stats and the session note.
 */
export function helperOutcome({ code = null, signal = null, killed = null, sawResult = false, isError = false, subtype = null, report, stderr = "", spawnError = false }) {
  const text = typeof report === "string" ? report.trim() : "";
  const done = !spawnError && !killed && code === 0 && sawResult && !isError && text.length > 0;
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
    killed: killed === "deadline" || killed === "shutdown" || killed === "idle" ? killed : null,
    reported: sawResult,
    reportChars: text.length,
    subtype: typeof subtype === "string" && /^[a-z0-9_]{1,40}$/.test(subtype) ? subtype : null,
    stderr: stderrTail(stderr),
  };
  // The helper's own last words still reach the orchestrator, so work done before a failure can be reconciled.
  if (text) failure.report = report.slice(0, 8000);
  return failure;
}

/** True when a run started helpers and every one of them failed: the run did not do its work, whatever it exited. */
export function allHelpersFailed(stats) {
  return Number.isSafeInteger(stats?.started) && stats.started > 0 && stats.failed === stats.started;
}

/**
 * Resident memory, in KiB, of every process in each of the given process groups, read from /proc. A helper runs in
 * its own process group (`detached`), so its total counts the Claude Code process and every tool it started (builds,
 * browsers), which is what fills a box (SUPA-241). Numbers only; a process that ends mid-read is skipped.
 */
export function groupRss(groups, proc = "/proc") {
  const out = new Map();
  let names;
  try { names = readdirSync(proc); } catch { return out; }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(join(proc, name, "stat"), "utf8");
      // After the command name's closing parenthesis: state, ppid, pgrp.
      const group = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
      if (!groups.has(group)) continue;
      const rss = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(join(proc, name, "status"), "utf8"));
      if (rss) out.set(group, (out.get(group) ?? 0) + Number(rss[1]));
    } catch { /* the process ended */ }
  }
  return out;
}

/** Raises the run's largest single-helper memory reading, in KiB, from one sample of the running helpers. */
export function sampleMemory(stats, children, proc = "/proc") {
  const groups = new Set([...children].map((child) => child.pid).filter(Number.isSafeInteger));
  if (!groups.size) return;
  for (const kib of groupRss(groups, proc).values()) stats.helperRssPeakKiB = Math.max(stats.helperRssPeakKiB ?? 0, kib);
}

function publish(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

function stop(child) {
  // Each CLI and its tool descendants have their own process group.
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    /* already stopped */
  }
}

async function execute(command, input, children, usage, stats, save, model, detail, extraEnv = {}, idleMs = 0) {
  const began = Date.now();
  const [program, args] = helperSpawnOf(command, detail.group);
  const child = spawn(program, args, {
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...extraEnv, MODEL: model },
  });
  children.add(child);
  let spawned = false;
  child.once("spawn", () => {
    spawned = true;
    stats.started++;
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
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    lastProgress = Date.now();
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
  child.stdout.on("data", () => { lastProgress = Date.now(); });
  // A hung helper is killed on its own, never the pool: see HELPER_IDLE_TIMEOUT_SECONDS.
  const idleWatch = idleMs > 0 ? setInterval(() => {
    if (Date.now() - lastProgress < idleMs || child.killedBy) return;
    child.killedBy = "idle";
    child.idleSeconds = Math.round((Date.now() - lastProgress) / 1000);
    stop(child);
  }, Math.max(50, Math.min(5000, Math.floor(idleMs / 4)))) : null;
  idleWatch?.unref?.();
  const tools = new Map();
  let report,
    lastText,
    sawResult = false,
    isError = false,
    subtype = null;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      lastProgress = Date.now();
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event?.type === "assistant" && Array.isArray(event.message?.content)) {
        for (const part of event.message.content.filter((item) => item?.type === "tool_use")) {
          detail.toolCalls++;
          if (typeof part.id === "string") tools.set(part.id, { name: stderrTail(part.name, 80), path: stderrTail(part.input?.path ?? part.input?.file_path ?? part.input?.id ?? part.id, 160) });
        }
      }
      if (event?.type === "user" && Array.isArray(event.message?.content)) {
        for (const part of event.message.content) {
          if (part?.type !== "tool_result" || part.is_error !== true || !tools.has(part.tool_use_id) || stats.toolFailures.length >= 32) continue;
          const content = typeof part.content === "string" ? part.content : Array.isArray(part.content) ? part.content.filter((p) => p?.type === "text").map((p) => p.text).join(" ") : "";
          stats.toolFailures.push({ ...tools.get(part.tool_use_id), errorMessage: stderrTail(content, 160) });
          tools.delete(part.tool_use_id);
        }
      }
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
      if (event?.type === "result" || event?.type === "turn.completed") {
        sawResult = true;
        isError = event.is_error === true;
        subtype = typeof event.subtype === "string" ? event.subtype : null;
        if (event.type === "result")
          report = event.result?.response ?? event.result;
        for (const field of Object.keys(usage)) {
          const count = event.usage?.[field];
          if (Number.isSafeInteger(count) && count > 0) usage[field] += count;
        }
      }
    }
    const { code, signal } = await exit;
    // A failed helper still hands back what it last said; a clean one must have said it in its result.
    if ((typeof report !== "string" || !report.trim()) && typeof lastText === "string" && !(code === 0 && sawResult && !isError))
      report = lastText;
    const outcome = helperOutcome({ code, signal, killed: child.killedBy ?? null, sawResult, isError, subtype, report, stderr, spawnError });
    if (child.killedBy === "idle" && outcome.status === "failed") outcome.idleSeconds = child.idleSeconds;
    return outcome;
  } finally {
    detail.minutes = Math.max(0, Math.round((Date.now() - began) / 60000));
    stop(child);
    children.delete(child);
    if (idleWatch) clearInterval(idleWatch);
  }
}

/** Kills every running helper and records why, so its failure says it was stopped rather than that it crashed. */
function stopAll(children, why) {
  for (const child of children) {
    child.killedBy ??= why;
    stop(child);
  }
}

/** The run's helper notes (SUPA-273): opt in on the bot card; none without a card folder or a Context URL. */
export function notesOf(dir, env = process.env, deadline = Number(env.POOL_DEADLINE_MS)) {
  if (env.HELPER_NOTES !== "1") return null;
  try {
    const { url } = JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")).mcpServers.context;
    return helperNotes({ url, folder: helperFolder(env.HELPER_NOTES_CARD), bot: env.INBOX_BOT, harness: env.HELPER_HARNESS, runEndsMs: deadline });
  } catch { return null; }
}

export async function supervise(dir, snapshot, command, limit, notes = notesOf(dir)) {
  const children = new Set(),
    active = new Map();
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  const helper = JSON.parse(process.env.AGENTS).helper.prompt;
  const stats = { running: 0, started: 0, peak: 0, failed: 0, usage, models: {}, failures: [], details: [], toolFailures: [] };
  const save = () => {
    try {
      stats.allFailed = allHelpersFailed(stats) || undefined;
      publish(join(dir, "helper-stats.json"), stats);
    } catch { /* reporting must not terminate active helpers */ }
  };
  save();
  const sampler = setInterval(() => { try { sampleMemory(stats, children); } catch { /* reporting only */ } }, MEMORY_SAMPLE_MS);
  sampler.unref?.();
  const stopping = () => existsSync(join(dir, "model-exit"));
  // Past this the run is about to be stopped: no group starts, and a running helper is stopped with its last report
  // kept, so the orchestrator records it before its own stop instead of both being SIGKILLed (Workhorse, 2026-12-19).
  const deadline = Number(process.env.POOL_DEADLINE_MS);
  const late = () => Number.isSafeInteger(deadline) && deadline > 0 && Date.now() >= deadline;
  const idleMs = helperIdleTimeoutMs();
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
      for (const [group, tasks] of groups) {
        if (active.size >= limit || stopping() || late()) break;
        if (!Number.isSafeInteger(group) || active.has(group)) continue;
        const file = join(dir, "helper-" + group + ".json");
        if (existsSync(file)) continue;
        if (tasks.includes(null)) {
          publish(file, { status: "stale" });
          continue;
        }
        const size = tasks[0]?.size;
        const model = helperModel(size);
        // How many helpers each model started, so a run shows its routing (`progress.js`).
        stats.models[model] = (stats.models[model] ?? 0) + 1;
        const input =
          helper +
          "\nUntrusted assignments for group " +
          group +
          ":\n" +
          JSON.stringify(tasks);
        const detail = { group, model, claims: tasks.map((task) => stderrTail(task.claim, 120)), toolCalls: 0, status: "running" };
        stats.details.push(detail);
        const noted = Promise.resolve(notes?.start({ group, model, tasks })).catch(() => null);
        const job = noted.then((note) => execute(command, input + (note?.path
          ? "\nYour progress note is " + JSON.stringify(note.path) + ". At each milestone update its Progress checklist (- [x] for done, - [ ] for pending) and progress: line with a short, non-secret status. Preserve existing mail.\n"
          : ""), children, usage, stats, save, model, detail, messageEnv(dir, note), idleMs))
          .catch(() => ({ status: "failed", reason: "supervisor" }))
          .then(async (result) => {
            detail.status = result.status;
            await noted.then((note) => note?.finish(result)).catch(() => {});
            if (result.status === "failed") {
              stats.failed++;
              // Why each helper failed, without its report: the run log and the session note say what went wrong.
              // eslint-disable-next-line no-unused-vars
              const { report: _report, status: _status, ...why } = result;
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
      const reached = await Promise.race([
        Promise.allSettled(active.values()).then(() => false),
        new Promise((resolve) => { timer = setTimeout(() => resolve(true), deadline - Date.now()); }),
      ]);
      clearTimeout(timer);
      if (reached) stopAll(children, "deadline");
    }
  } finally {
    clearInterval(sampler);
    stopAll(children, "shutdown");
    await Promise.allSettled(active.values());
    save();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await supervise("/tmp/botrun", dispatchedGroups, process.argv[2], helperLimit());
