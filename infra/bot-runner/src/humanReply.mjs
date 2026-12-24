/**
 * Container-only daemon for the reserved human-reply slot (HUMAN_REPLY_SLOT).
 * Never imported by the Cloudflare Worker bundle; shared constants/helpers live in `./humanReplyPlan.mjs`.
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { SHORT_RUN_MS, fromPerson, personFirstOn } from "./personFirst.mjs";
import {
  FORK_TIMEOUT_MS,
  HUMAN_ACTIVE,
  HUMAN_DONE,
  HUMAN_INBOX,
  HUMAN_READY,
  HUMAN_STATS,
  HUMAN_STOP,
  KILL_GRACE_MS,
  MAIN_INBOX,
  MIN_FRESH_MS,
  POLL_INTERVAL_MS,
  REPLY_TIMEOUT_MS,
  RUN_WRAP_UP_MS,
  SESSION_ID,
  actedOf,
  finalTextOf,
  forkReplyCommandOf,
  humanReplyCommandOf,
  humanReplyModel,
  humanReplyPrompt,
  parseStreamOutcome,
  replyHarnessOf,
  sessionIdOf,
  snapshotText,
  steerItemOf,
  steerOf,
} from "./humanReplyPlan.mjs";
import { MAX_ENDS, replyEndOf, sentReply } from "./replyEnds.mjs";

export {
  FORK_TIMEOUT_MS,
  HUMAN_ACTIVE,
  HUMAN_DONE,
  HUMAN_INBOX,
  HUMAN_LOCK,
  HUMAN_READY,
  HUMAN_RUN_DIR,
  HUMAN_STATS,
  HUMAN_STOP,
  KILL_GRACE_MS,
  MAIN_INBOX,
  MIN_FRESH_MS,
  ORCHESTRATOR_SESSION,
  POLL_INTERVAL_MS,
  REPLY_TIMEOUT_MS,
  STOP_WAIT_SECONDS,
  actedOf,
  finalTextOf,
  forkReplyCommandOf,
  humanInboxCommand,
  humanReplyCommandOf,
  humanReplyModel,
  humanReplyPrompt,
  humanReplySlotOn,
  parseStreamOutcome,
  replyHarnessOf,
  sessionIdOf,
  snapshotText,
  steerItemOf,
  steerOf,
} from "./humanReplyPlan.mjs";

/** Atomically deliver a JSON item back into the main loop's inbox as a fallback (or, `kind` "steer", a steer). */
export function writeFallbackItem(rawJson, mainInbox = MAIN_INBOX, kind = "human-fb") {
  mkdirSync(mainInbox, { recursive: true });
  const stamp = `${Date.now()}-${process.hrtime.bigint()}-${Math.floor(Math.random() * 1e6)}`;
  const tmp = join(mainInbox, `${stamp}-${kind}.tmp`);
  const target = join(mainInbox, `${stamp}-${kind}.json`);
  writeFileSync(tmp, rawJson);
  renameSync(tmp, target);
  return target;
}

function writeJsonAtomic(filePath, data) {
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, filePath);
}

function listJsonFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => join(dir, name));
}

/** At most `max` bytes from the start of `file`, or "" when it cannot be read. */
function head(file, max = 64 * 1024) {
  let fd = null;
  try {
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(max);
    const length = readSync(fd, buffer, 0, max, 0);
    return buffer.subarray(0, length).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== null) try { closeSync(fd); } catch { /* ignore */ }
  }
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

const codexHomeOf = (env, runDir) => (typeof env?.CODEX_HOME === "string" && env.CODEX_HOME ? env.CODEX_HOME : join(runDir, "codex"));

/**
 * The Codex rollout of thread `threadId` under `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<ts>-<id>.jsonl`, found by its
 * id and never as the newest file: helpers share CODEX_HOME. Null when there is none.
 */
export function findRollout(codexHome, threadId) {
  if (typeof threadId !== "string" || !SESSION_ID.test(threadId)) return null;
  const suffix = `-${threadId}.jsonl`;
  const walk = (dir, depth) => {
    let names = [];
    try { names = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const entry of names) {
      const path = join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) {
        const found = walk(path, depth + 1);
        if (found) return found;
      } else if (entry.isFile() && depth === 3 && entry.name.startsWith("rollout-") && entry.name.endsWith(suffix)) {
        return path;
      }
    }
    return null;
  };
  return walk(join(codexHome, "sessions"), 0);
}

/**
 * The live orchestrator's session: the state file first, then the head of out.jsonl. For Codex only with its rollout
 * on disk, since a fork reads it. Null when it is not known (yet), or belongs to another harness.
 */
export function orchestratorSession(harness, { runDir = dirname(MAIN_INBOX), env = process.env } = {}) {
  const saved = readJson(join(runDir, "orchestrator-session.json"));
  let sessionId = saved?.harness === harness && typeof saved.sessionId === "string" && SESSION_ID.test(saved.sessionId) ? saved.sessionId : null;
  sessionId ??= sessionIdOf(head(join(runDir, "out.jsonl")), harness);
  if (!sessionId) return null;
  if (!replyHarnessOf(harness).needsRollout) return { harness, sessionId };
  const codexHome = codexHomeOf(env, runDir);
  const savedPath = typeof saved?.rolloutPath === "string" && saved.sessionId === sessionId
    && saved.rolloutPath.startsWith(join(codexHome, "sessions") + "/") && saved.rolloutPath.endsWith(`-${sessionId}.jsonl`)
    && existsSync(saved.rolloutPath) ? saved.rolloutPath : null;
  const rolloutPath = savedPath ?? findRollout(codexHome, sessionId);
  return rolloutPath ? { harness, sessionId, rolloutPath } : null;
}

/**
 * Writes /tmp/botrun/orchestrator-session.json ({harness, sessionId, rolloutPath?, startedAt}) atomically once the
 * orchestrator's id is in out.jsonl, and again when a Codex rollout shows up. Returns whether the record is complete.
 */
export function recordSession(harness, { runDir = dirname(MAIN_INBOX), env = process.env, now = Date.now() } = {}) {
  const file = join(runDir, "orchestrator-session.json");
  const saved = readJson(file);
  const needsRollout = replyHarnessOf(harness).needsRollout;
  if (saved?.harness === harness && saved.sessionId && (!needsRollout || saved.rolloutPath)) return true;
  const sessionId = sessionIdOf(head(join(runDir, "out.jsonl")), harness);
  if (!sessionId) return false;
  const rolloutPath = needsRollout ? findRollout(codexHomeOf(env, runDir), sessionId) : null;
  try {
    writeJsonAtomic(file, { harness, sessionId, ...(rolloutPath ? { rolloutPath } : {}), startedAt: Number.isFinite(saved?.startedAt) ? saved.startedAt : now });
  } catch {
    return false;
  }
  return !needsRollout || Boolean(rolloutPath);
}

/**
 * Removes what a forked reply left: Claude's fork session (`<fork id>.jsonl` and its folder under the config's
 * projects), and any Codex rollout of the fork's thread (an ephemeral fork writes none). Never the orchestrator's own.
 */
export function cleanupFork(harness, stdout, sourceId, { env = process.env, runDir = dirname(MAIN_INBOX) } = {}) {
  const forkId = sessionIdOf(stdout, harness);
  if (!forkId || forkId === sourceId) return 0;
  let removed = 0;
  const cleanup = replyHarnessOf(harness).forkCleanup;
  if (cleanup === "codex-rollouts") {
    for (let path = findRollout(codexHomeOf(env, runDir), forkId); path; path = findRollout(codexHomeOf(env, runDir), forkId)) {
      try { rmSync(path, { force: true }); removed += 1; } catch { break; }
    }
    return removed;
  }
  if (cleanup !== "claude-projects") return 0;
  const config = typeof env?.CLAUDE_CONFIG_DIR === "string" && env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR
    : typeof env?.HOME === "string" && env.HOME.startsWith("/") ? join(env.HOME, ".claude") : null;
  if (!config) return 0;
  let projects = [];
  try { projects = readdirSync(join(config, "projects")); } catch { return 0; }
  for (const project of projects) {
    for (const path of [join(config, "projects", project, `${forkId}.jsonl`), join(config, "projects", project, forkId)]) {
      if (!existsSync(path)) continue;
      try { rmSync(path, { recursive: true, force: true }); removed += 1; } catch { /* best effort */ }
    }
  }
  return removed;
}

/**
 * The main run's live state from /tmp/botrun at reply time, for `snapshotText`: phase (the markers `live.js` reads),
 * elapsed time, helper counts and the running helpers' claims (helper-stats.json), held claims, and budget state
 * (person-first cutoff, wrap-up, model exit, `RUN_URGENT_EXTRA`). Never throws.
 */
export function readLiveState(runDir = dirname(MAIN_INBOX), { env = process.env, now = Date.now() } = {}) {
  const at = (name) => join(runDir, name);
  let prepared = false;
  try { prepared = statSync(at("prepare")).size > 0; } catch { prepared = false; }
  const modelExited = existsSync(at("model-exit"));
  const phase = existsSync(at("exit")) ? "run ended"
    : modelExited ? "orchestrator finished its turn; the run is closing"
    : prepared || existsSync(at("launched")) ? "running"
    : existsSync(at("preparing")) ? "preparing" : "starting";
  const tasks = readJson(at("tasks.json"));
  const session = readJson(at("orchestrator-session.json"));
  const startedAt = Number.isFinite(tasks?.startedAt) ? tasks.startedAt : Number.isFinite(session?.startedAt) ? session.startedAt : null;
  const elapsedMs = startedAt === null ? null : Math.max(0, now - startedAt);
  const stats = readJson(at("helper-stats.json"));
  // Without the unified inbox, helpers are the model's own subagents: no pool counts them.
  const helpersUntracked = env?.UNIFIED_INBOX !== "1" && !stats;
  const helpers = stats && typeof stats === "object" ? {
    started: stats.started, running: stats.running, peak: stats.peak, failed: stats.failed,
    runningDetails: (Array.isArray(stats.details) ? stats.details : []).filter((d) => d?.status === "running")
      .map((d) => ({ group: d.group, model: typeof d.model === "string" ? d.model : "", claims: Array.isArray(d.claims) ? d.claims.filter((c) => typeof c === "string") : [] })),
  } : null;
  const jobs = tasks?.jobs && typeof tasks.jobs === "object" ? Object.values(tasks.jobs) : null;
  const cutoff = existsSync(at("cutoff")) || (tasks !== null && personFirstOn(env?.PERSON_FIRST) && !tasks.scope && elapsedMs !== null && elapsedMs > SHORT_RUN_MS);
  return {
    phase,
    ...(elapsedMs !== null ? { elapsedMs } : {}),
    helpers,
    ...(helpersUntracked ? { helpersUntracked: true } : {}),
    ...(jobs ? { claimed: jobs.filter((j) => j?.status === "claimed").length } : {}),
    cutoff,
    wrapUp: tasks !== null && elapsedMs !== null && elapsedMs > RUN_WRAP_UP_MS,
    modelExited,
    urgentExtra: env?.RUN_URGENT_EXTRA === "1",
  };
}

function drainToMainInbox(humanInbox, mainInbox) {
  let moved = 0;
  for (const file of listJsonFiles(humanInbox)) {
    try {
      const raw = readFileSync(file, "utf8");
      writeFallbackItem(raw, mainInbox);
      rmSync(file, { force: true });
      moved += 1;
    } catch {
      // Leave in humanInbox so leftoverCommand() still catches it.
    }
  }
  return moved;
}

function runCommandWithTimeout(command, prompt, { env, timeoutMs = REPLY_TIMEOUT_MS, killGraceMs = KILL_GRACE_MS }) {
  return new Promise((resolve) => {
    let stdout = "";
    let killed = false;
    let spawnError = false;
    let settled = false;
    let killTimer = null;
    const child = spawn("bash", ["-c", command], { env, stdio: ["pipe", "pipe", "pipe"] });

    const done = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({ code, killed, stdout, spawnError });
    };

    const timer = setTimeout(() => {
      killed = true;
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
      killTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* already gone */ }
      }, killGraceMs);
      killTimer.unref?.();
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk) => {
      if (stdout.length < 512 * 1024) stdout += chunk.toString("utf8");
    });
    // Drain stderr without buffering or logging message text.
    child.stderr?.on("data", () => {});
    child.on("error", () => {
      spawnError = true;
      done(null);
    });
    child.on("close", (code) => done(code));
    child.stdin?.on("error", () => {});
    try {
      child.stdin?.end(prompt);
    } catch {
      // Handled by close/error listeners.
    }
  });
}

/**
 * Process one queued human-reply item inside the reserved slot. Never throws.
 *
 * With the live orchestrator's session known (`orchestratorSession`), the reply first runs as a fork of it, so it knows
 * what the run is doing, under the same restrictions, for at most `forkTimeoutMs`. A fork that fails before any
 * assistant output is retried fresh with what is left of `timeoutMs`; one that failed after output may already have
 * replied, so it goes to the main inbox (as any failed reply does) instead of a second reply here. A successful reply
 * whose last line is `STEER: <directive>` hands the directive to the main inbox as a steer item.
 */
export async function processHumanItem(filePath, {
  harness = "claude-code",
  command = humanReplyCommandOf(harness),
  forkCommandOf = forkReplyCommandOf,
  dirs = { inbox: HUMAN_INBOX, active: HUMAN_ACTIVE, done: HUMAN_DONE, mainInbox: MAIN_INBOX },
  runDir = dirname(dirs.mainInbox),
  env = process.env,
  bot = env.INBOX_BOT ?? "",
  botName = env.INBOX_BOT_NAME ?? "",
  cardPath = env.INBOX_CARD_PATH ?? "",
  model = humanReplyModel(env.HELPER_MODELS, env.MODEL),
  timeoutMs = REPLY_TIMEOUT_MS,
  forkTimeoutMs = FORK_TIMEOUT_MS,
  minFreshMs = MIN_FRESH_MS,
  killGraceMs = KILL_GRACE_MS,
  stats = null,
} = {}) {
  const name = basename(filePath);
  const activePath = join(dirs.active, name);
  mkdirSync(dirs.active, { recursive: true });
  mkdirSync(dirs.done, { recursive: true });
  try {
    renameSync(filePath, activePath);
  } catch {
    return { status: "skipped", reason: "gone" };
  }

  let raw = "";
  let item = null;
  try {
    raw = readFileSync(activePath, "utf8");
    item = JSON.parse(raw);
  } catch {
    rmSync(activePath, { force: true });
    if (stats) stats.failed += 1;
    return { status: "failed", reason: "invalid-json" };
  }

  if (!fromPerson(item) || !command) {
    try {
      writeFallbackItem(raw, dirs.mainInbox);
      rmSync(activePath, { force: true });
      if (stats) stats.fellBack += 1;
      return { status: "fallback", reason: !command ? "unsupported-harness" : "not-human" };
    } catch {
      return { status: "failed", reason: "fallback-error" };
    }
  }

  const started = Date.now();
  let waitMs = 0;
  try { waitMs = Math.max(0, started - statSync(activePath).mtimeMs); } catch { waitMs = 0; }
  const deadline = started + timeoutMs;
  if (stats) {
    stats.started += 1;
    stats.running = 1;
    stats.model = model || stats.model;
  }

  let snapshot = "";
  try { snapshot = snapshotText(readLiveState(runDir, { env })); } catch { snapshot = ""; }
  const childEnv = { ...env, ...(model ? { MODEL: model } : {}) };
  let session = null;
  try { session = orchestratorSession(harness, { runDir, env }); } catch { session = null; }
  const forkCommand = session ? forkCommandOf(harness, session.sessionId) : null;

  let mode = "fresh";
  let result = null;
  let outcome = { ok: false, reason: "not-run" };
  let retryFresh = true;
  if (forkCommand) {
    mode = "forked";
    const forkPrompt = humanReplyPrompt(item, { bot, botName, cardPath, snapshot, forked: true });
    result = await runCommandWithTimeout(forkCommand, forkPrompt, { env: childEnv, timeoutMs: Math.min(forkTimeoutMs, timeoutMs), killGraceMs });
    try { cleanupFork(harness, result.stdout, session.sessionId, { env, runDir }); } catch { /* best effort */ }
    outcome = parseStreamOutcome({ harness, ...result });
    if (!outcome.ok) {
      if (stats) stats.forkFailed = (stats.forkFailed ?? 0) + 1;
      // Output means it may already have replied: never a second reply from this slot.
      retryFresh = !actedOf({ harness, stdout: result.stdout });
      outcome = { ok: false, reason: `fork-${outcome.reason}` };
    }
  }
  if (!outcome.ok && retryFresh) {
    // Without a fork the fresh reply has the whole budget; after one, what is left of it, and none under minFreshMs.
    const remaining = forkCommand ? deadline - Date.now() : timeoutMs;
    if (!forkCommand || remaining >= minFreshMs) {
      mode = "fresh";
      const prompt = humanReplyPrompt(item, { bot, botName, cardPath, snapshot });
      result = await runCommandWithTimeout(command, prompt, { env: childEnv, timeoutMs: remaining, killGraceMs });
      outcome = parseStreamOutcome({ harness, ...result });
    }
  }
  const durationMs = Math.max(0, Date.now() - started);

  if (stats) {
    stats.running = 0;
    stats.lastDurationMs = durationMs;
    stats.lastMode = mode;
    // What the runner logs of it (`replyEnds.js`): outcomes and times only.
    stats.ends = [...(stats.ends ?? []), replyEndOf({ n: stats.started, outcome, sent: sentReply(result?.stdout), mode, durationMs, waitMs })].slice(-MAX_ENDS);
  }

  if (outcome.ok) {
    try {
      renameSync(activePath, join(dirs.done, name));
    } catch {
      rmSync(activePath, { force: true });
    }
    if (stats) {
      stats.replied += 1;
      if (mode === "forked") stats.forked = (stats.forked ?? 0) + 1;
    }
    const directive = steerOf(finalTextOf({ harness, stdout: result?.stdout }));
    if (directive) {
      try {
        writeFallbackItem(JSON.stringify(steerItemOf(item, directive)), dirs.mainInbox, "steer");
        if (stats) stats.steered = (stats.steered ?? 0) + 1;
      } catch {
        // The person has their reply; a lost directive only means the run goes on as it was.
      }
    }
    return { status: "replied", reason: "ok", mode, durationMs, ...(directive ? { steer: directive } : {}) };
  }

  try {
    writeFallbackItem(raw, dirs.mainInbox);
    rmSync(activePath, { force: true });
  } catch {
    // Keep activePath so leftoverCommand() still recovers it on exit.
  }
  if (stats) {
    stats.failed += 1;
    stats.fellBack += 1;
  }
  return { status: "fallback", reason: outcome.reason, mode, durationMs };
}

/**
 * Single-threaded FIFO daemon for the reserved human-reply slot.
 * Exits cleanly when `stopPath` appears (after draining unstarted items to `mainInbox`) or on SIGTERM/SIGINT.
 */
export async function runHumanReplyDaemon({
  harness = "claude-code",
  command = humanReplyCommandOf(harness),
  forkCommandOf = forkReplyCommandOf,
  dirs = { inbox: HUMAN_INBOX, active: HUMAN_ACTIVE, done: HUMAN_DONE, mainInbox: MAIN_INBOX },
  runDir = dirname(dirs.mainInbox),
  readyPath = HUMAN_READY,
  stopPath = HUMAN_STOP,
  statsPath = HUMAN_STATS,
  env = process.env,
  pollMs = POLL_INTERVAL_MS,
  timeoutMs = REPLY_TIMEOUT_MS,
  killGraceMs = KILL_GRACE_MS,
  shouldStop = () => existsSync(stopPath),
} = {}) {
  mkdirSync(dirs.inbox, { recursive: true });
  mkdirSync(dirs.active, { recursive: true });
  mkdirSync(dirs.done, { recursive: true });
  mkdirSync(dirs.mainInbox, { recursive: true });

  const model = humanReplyModel(env.HELPER_MODELS, env.MODEL);
  const stats = { started: 0, replied: 0, failed: 0, fellBack: 0, running: 0, lastDurationMs: 0, model };
  const saveStats = () => {
    try { writeJsonAtomic(statsPath, stats); } catch { /* telemetry never breaks replies */ }
  };

  let signalStop = false;
  const onSignal = () => { signalStop = true; };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);

  try {
    writeFileSync(readyPath, String(process.pid));
    saveStats();
    // The orchestrator's session is recorded as soon as its id is in out.jsonl, so a reply can fork it.
    let recorded = typeof replyHarnessOf(harness).forkCommand !== "function";
    while (!signalStop) {
      if (!recorded) {
        try { recorded = recordSession(harness, { runDir, env }); } catch { recorded = false; }
      }
      const files = listJsonFiles(dirs.inbox);
      if (files.length === 0) {
        if (shouldStop()) break;
        await sleep(pollMs);
        continue;
      }
      if (shouldStop()) break;
      await processHumanItem(files[0], { harness, command, forkCommandOf, dirs, runDir, env, model, timeoutMs, killGraceMs, stats });
      saveStats();
    }
    if (shouldStop() || signalStop) {
      const moved = drainToMainInbox(dirs.inbox, dirs.mainInbox);
      if (moved > 0) {
        stats.fellBack += moved;
        saveStats();
      }
    }
  } finally {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
    try { rmSync(readyPath, { force: true }); } catch { /* ignore */ }
  }
  return stats;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const harness = process.argv[2] || "claude-code";
  const command = process.argv[3] || humanReplyCommandOf(harness);
  if (!command) process.exit(0);
  await runHumanReplyDaemon({ harness, command });
}
