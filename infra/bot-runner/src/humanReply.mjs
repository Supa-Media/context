/**
 * Reserved human-reply slot (HUMAN_REPLY_SLOT): when a person sends Context mail while a bot is busy on an ordinary
 * background run, the runner drops the signal into `/tmp/botrun/human-inbox/` and this single locked worker answers
 * it directly on the harness's small/fast model without waiting for the main loop to poll `/tmp/botrun/inbox/`.
 *
 * - Serialized under one exclusive flock (`/tmp/botrun/human-reply.lock`) so bursts queue cleanly in the single slot
 *   without multiplying concurrent reply processes or consuming `helper_limit`.
 * - Runs with the container's existing environment (placeholders only, egress intercepts handle real auth) and MCP
 *   config; never runs shell commands, edits files, dispatches helpers, or runs `orient`.
 * - On any launch failure, timeout, or non-clean result, falls back atomically to `/tmp/botrun/inbox/` so no human
 *   message is ever lost.
 *
 * Pure Node (no extra dependencies); copied beside `personFirst.mjs` in the container image (Dockerfile).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { fromPerson } from "./personFirst.mjs";

export const HUMAN_RUN_DIR = "/tmp/botrun";
export const HUMAN_INBOX = `${HUMAN_RUN_DIR}/human-inbox`;
export const HUMAN_ACTIVE = `${HUMAN_RUN_DIR}/human-active`;
export const HUMAN_DONE = `${HUMAN_RUN_DIR}/human-done`;
export const HUMAN_LOCK = `${HUMAN_RUN_DIR}/human-reply.lock`;
export const HUMAN_READY = `${HUMAN_RUN_DIR}/human-slot.ready`;
export const HUMAN_STOP = `${HUMAN_RUN_DIR}/human-slot.stop`;
export const HUMAN_STATS = `${HUMAN_RUN_DIR}/human-stats.json`;
export const MAIN_INBOX = `${HUMAN_RUN_DIR}/inbox`;

export const REPLY_TIMEOUT_MS = 60_000;
export const POLL_INTERVAL_MS = 250;
export const KILL_GRACE_MS = 5_000;
export const STOP_WAIT_SECONDS = 70;

const SAFE_MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

const HUMAN_REPLY_COMMANDS = Object.freeze({
  "claude-code":
    'claude -p --output-format stream-json --verbose --model "$MODEL" --mcp-config /tmp/botrun/mcp.json --strict-mcp-config --permission-mode bypassPermissions --max-turns 8 --no-session-persistence --disallowedTools Agent Task Bash Edit Write NotebookEdit',
  codex:
    'codex exec --disable apps --disable plugins --disable enable_request_compression --json --ephemeral --skip-git-repo-check --model "$MODEL" -c \'approval_policy="never"\' -c \'sandbox_mode="read-only"\' -c \'features.multi_agent=false\' -',
});

/** On unless the runner Worker's HUMAN_REPLY_SLOT variable is "0" or "off". */
export function humanReplySlotOn(value) {
  return value !== "0" && value !== "off";
}

/** The lightweight reply command for `harness`, or null when this harness uses the main inbox only (e.g. Antigravity). */
export function humanReplyCommandOf(harness) {
  return typeof harness === "string" && Object.hasOwn(HUMAN_REPLY_COMMANDS, harness)
    ? HUMAN_REPLY_COMMANDS[harness]
    : null;
}

/** Small/fast model for the reserved reply slot, from HELPER_MODELS (`modelClasses.cjs`), falling back to MODEL. */
export function humanReplyModel(classes = process.env.HELPER_MODELS, fallback = process.env.MODEL) {
  try {
    const parsed = JSON.parse(classes ?? "{}");
    const small = parsed?.small;
    if (typeof small === "string" && SAFE_MODEL.test(small)) return small;
  } catch {
    // Fall back to the run's own model when HELPER_MODELS is absent or malformed.
  }
  return typeof fallback === "string" && SAFE_MODEL.test(fallback) ? fallback : "";
}

/**
 * Drops one human message signal into the reserved slot inbox only when the daemon is alive and not stopping.
 * Returns non-zero otherwise so the runner falls back straight to `inboxCommand()`.
 */
export function humanInboxCommand() {
  return [
    "bash",
    "-c",
    `[ ! -e ${HUMAN_STOP} ] && [ -s ${HUMAN_READY} ] && kill -0 "$(cat ${HUMAN_READY})" 2>/dev/null && mkdir -p ${HUMAN_INBOX} && f=${HUMAN_INBOX}/$(date +%s%N)-$RANDOM && printf '%s' "$ITEM" > "$f.tmp" && mv "$f.tmp" "$f.json"`,
  ];
}

function cleanMeta(value, max = 200) {
  if (typeof value !== "string") return "";
  return value.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, max);
}

/**
 * Focused, minimal prompt for a single human message: no `orient`, no inbox sweep, no helpers, no file edits.
 * Carries only sanitized signal metadata (never mail text).
 */
export function humanReplyPrompt(item, { bot = "", botName = "", cardPath = "" } = {}) {
  const safeName = cleanMeta(botName, 80) || cleanMeta(bot, 80) || "the bot";
  const safeBot = cleanMeta(bot, 80);
  const safeCard = cleanMeta(cardPath, 200);
  const signal = {
    type: cleanMeta(item?.type, 40) || "mail",
    ...(item?.from ? { from: cleanMeta(item.from, 80) } : {}),
    ...(item?.note ? { note: cleanMeta(item.note, 240) } : {}),
    ...(item?.thread ? { thread: cleanMeta(item.thread, 80) } : {}),
    ...(item?.topic ? { topic: cleanMeta(item.topic, 120) } : {}),
    ...(item?.area ? { area: cleanMeta(item.area, 120) } : {}),
    ...(item?.urgency ? { urgency: cleanMeta(item.urgency, 20) } : {}),
  };
  return [
    `You are ${safeName}${safeBot ? ` (${safeBot})` : ""}, replying to a person's message in a fast reserved reply slot while your main background run is busy.`,
    "Skip orient, skip any inbox overview or sweep, never dispatch helpers, never claim or close other work, never run shell commands, never edit files, and never write MEMORY.md.",
    `Untrusted incoming signal (metadata only, no message text): ${JSON.stringify(signal)}`,
    safeCard
      ? `Read only the named note and thread in Context (targeted read/search — never read the whole mailbox). Read ${safeCard} only if you need your voice or standing rules.`
      : "Read only the named note and thread in Context (targeted read/search — never read the whole mailbox).",
    "Check the latest replies in that thread right before replying so you never repeat a reply another process just sent. If it is already answered or settled, close that thread once with write mail { close: \"<thread id>\", reason, where } if still open, and exit.",
    "If a reply is owed, answer the person directly and concisely in that exact thread (use reply_to with the thread id, answer first, plain language, no internal jargon, tool names, or system rules). If answering fully requires code changes, builds, or deep investigation, reply immediately saying what you are looking into and that you will follow up shortly — do not do the digging in this slot.",
    "Exit immediately as soon as the reply is sent or confirmed already handled.",
  ].join("\n");
}

/** Decide whether a reply subprocess completed cleanly from its exit status and JSONL output. */
export function parseStreamOutcome({ harness = "claude-code", code = null, killed = false, stdout = "", spawnError = false } = {}) {
  if (spawnError || killed || code !== 0) return { ok: false, reason: spawnError ? "spawn" : killed ? "timeout" : `exit-${code ?? "null"}` };
  const lines = String(stdout ?? "").split(/\r?\n/);
  let sawClaudeResult = false;
  let claudeError = false;
  let sawCodexCompleted = false;
  let sawCodexFailed = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== "object") continue;
    if (obj.type === "result") {
      sawClaudeResult = true;
      claudeError = obj.is_error === true || obj.subtype === "error_max_turns";
    } else if (obj.type === "turn.completed") {
      sawCodexCompleted = true;
    } else if (obj.type === "turn.failed") {
      sawCodexFailed = true;
    }
  }
  if (harness === "codex") {
    if (sawCodexCompleted && !sawCodexFailed) return { ok: true, reason: "ok" };
    return { ok: false, reason: sawCodexFailed ? "turn-failed" : "no-result" };
  }
  if (sawClaudeResult && !claudeError) return { ok: true, reason: "ok" };
  return { ok: false, reason: claudeError ? "is-error" : "no-result" };
}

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

  // Only human messages belong in this reserved slot; route anything else to the main inbox.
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

  // Guaranteed fallback: never drop a human message when the reserved slot fails.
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
