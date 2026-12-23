/**
 * Pure, dependency-free contract for the reserved human-reply slot (HUMAN_REPLY_SLOT).
 * Safe to bundle inside Cloudflare Workers (no Node built-ins). Used by both the Durable Object
 * (`runner.js`, `scripts.js`, `harnesses.js`) and the container daemon (`humanReply.mjs`).
 */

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
export function humanReplyModel(classes, fallback) {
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
