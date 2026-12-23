/**
 * Container-only daemon for the reserved human-reply slot (HUMAN_REPLY_SLOT).
 * Never imported by the Cloudflare Worker bundle; shared constants/helpers live in `./humanReplyPlan.mjs`.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { fromPerson } from "./personFirst.mjs";
import {
  HUMAN_ACTIVE,
  HUMAN_DONE,
  HUMAN_INBOX,
  HUMAN_READY,
  HUMAN_STATS,
  HUMAN_STOP,
  KILL_GRACE_MS,
  MAIN_INBOX,
  POLL_INTERVAL_MS,
  REPLY_TIMEOUT_MS,
  humanReplyCommandOf,
  humanReplyModel,
  humanReplyPrompt,
  parseStreamOutcome,
} from "./humanReplyPlan.mjs";

export {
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
  POLL_INTERVAL_MS,
  REPLY_TIMEOUT_MS,
  STOP_WAIT_SECONDS,
  humanInboxCommand,
  humanReplyCommandOf,
  humanReplyModel,
  humanReplyPrompt,
  humanReplySlotOn,
  parseStreamOutcome,
} from "./humanReplyPlan.mjs";

/** Atomically deliver a JSON item back into the main loop's inbox as a fallback. */
export function writeFallbackItem(rawJson, mainInbox = MAIN_INBOX) {
  mkdirSync(mainInbox, { recursive: true });
  const stamp = `${Date.now()}-${process.hrtime.bigint()}-${Math.floor(Math.random() * 1e6)}`;
  const tmp = join(mainInbox, `${stamp}-human-fb.tmp`);
  const target = join(mainInbox, `${stamp}-human-fb.json`);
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

/** Process one queued human-reply item inside the reserved slot. Never throws. */
export async function processHumanItem(filePath, {
  harness = "claude-code",
  command = humanReplyCommandOf(harness),
  dirs = { inbox: HUMAN_INBOX, active: HUMAN_ACTIVE, done: HUMAN_DONE, mainInbox: MAIN_INBOX },
  env = process.env,
  bot = env.INBOX_BOT ?? "",
  botName = env.INBOX_BOT_NAME ?? "",
  cardPath = env.INBOX_CARD_PATH ?? "",
  model = humanReplyModel(env.HELPER_MODELS, env.MODEL),
  timeoutMs = REPLY_TIMEOUT_MS,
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
  if (stats) {
    stats.started += 1;
    stats.running = 1;
    stats.model = model || stats.model;
  }

  const prompt = humanReplyPrompt(item, { bot, botName, cardPath });
  const childEnv = { ...env, ...(model ? { MODEL: model } : {}) };
  const result = await runCommandWithTimeout(command, prompt, { env: childEnv, timeoutMs, killGraceMs });
  const outcome = parseStreamOutcome({ harness, ...result });
  const durationMs = Math.max(0, Date.now() - started);

  if (stats) {
    stats.running = 0;
    stats.lastDurationMs = durationMs;
  }

  if (outcome.ok) {
    try {
      renameSync(activePath, join(dirs.done, name));
    } catch {
      rmSync(activePath, { force: true });
    }
    if (stats) stats.replied += 1;
    return { status: "replied", reason: "ok", durationMs };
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
  return { status: "fallback", reason: outcome.reason, durationMs };
}

/**
 * Single-threaded FIFO daemon for the reserved human-reply slot.
 * Exits cleanly when `stopPath` appears (after draining unstarted items to `mainInbox`) or on SIGTERM/SIGINT.
 */
export async function runHumanReplyDaemon({
  harness = "claude-code",
  command = humanReplyCommandOf(harness),
  dirs = { inbox: HUMAN_INBOX, active: HUMAN_ACTIVE, done: HUMAN_DONE, mainInbox: MAIN_INBOX },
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
    while (!signalStop) {
      const files = listJsonFiles(dirs.inbox);
      if (files.length === 0) {
        if (shouldStop()) break;
        await sleep(pollMs);
        continue;
      }
      if (shouldStop()) break;
      await processHumanItem(files[0], { harness, command, dirs, env, model, timeoutMs, killGraceMs, stats });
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
