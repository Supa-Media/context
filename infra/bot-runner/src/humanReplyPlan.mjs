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
/** The live orchestrator's session, written once its id shows in out.jsonl (`sessionWatchCommand`). */
export const ORCHESTRATOR_SESSION = `${HUMAN_RUN_DIR}/orchestrator-session.json`;
/** Steer items `work.mjs` took from the inbox and has not shown the orchestrator yet, and the ones it has. */
export const STEERS = `${HUMAN_RUN_DIR}/steers`;
export const STEERS_SEEN = `${HUMAN_RUN_DIR}/steers-seen`;

export const REPLY_TIMEOUT_MS = 120_000;
export const POLL_INTERVAL_MS = 250;
export const KILL_GRACE_MS = 5_000;
/**
 * A forked reply gets this much of `REPLY_TIMEOUT_MS`; a fresh retry after a fork that did nothing gets what is left of
 * it, and none under `MIN_FRESH_MS`. Fork plus retry, each with its kill grace, stays inside `STOP_WAIT_SECONDS`.
 */
export const FORK_TIMEOUT_MS = 80_000;
export const MIN_FRESH_MS = 10_000;
export const STOP_WAIT_SECONDS = 130;
/** The run's wrap-up point, the same as `work.mjs` `WRAP_UP_MS` (a test holds them equal); the box has no `work.mjs`. */
export const RUN_WRAP_UP_MS = 110 * 60_000;
/** The live-state snapshot and a steer directive are bounded so a busy run cannot flood the reply prompt or the inbox. */
export const SNAPSHOT_MAX = 1_500;
export const STEER_MAX = 300;
/** What every steer item and every surfaced steer says, so no reader takes it for a message still owed a reply. */
export const STEER_NOTICE = "Already answered by the reply slot: act on this directive, do NOT reply to the person again.";

const SAFE_MODEL = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
/** The only session id shape ever put in a shell command: Claude's session ids and Codex's thread ids are UUIDs. */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The reply slot's restrictions, shared by the fresh and the forked command: read-only, no helpers, no shell, no edits.
const CLAUDE_REPLY_FLAGS =
  '--output-format stream-json --verbose --model "$MODEL" --mcp-config /tmp/botrun/mcp.json --strict-mcp-config --permission-mode bypassPermissions --max-turns 8';
const CLAUDE_REPLY_DENY = "--disallowedTools Agent Task Bash Edit Write NotebookEdit";
const CODEX_REPLY_FLAGS =
  '--disable apps --disable plugins --disable enable_request_compression --json --ephemeral --skip-git-repo-check --model "$MODEL" -c \'approval_policy="never"\' -c \'sandbox_mode="read-only"\' -c \'features.multi_agent=false\'';

const HUMAN_REPLY_COMMANDS = Object.freeze({
  "claude-code": `claude -p ${CLAUDE_REPLY_FLAGS} --no-session-persistence ${CLAUDE_REPLY_DENY}`,
  codex: `codex exec ${CODEX_REPLY_FLAGS} -`,
});

/** On unless the runner Worker's HUMAN_REPLY_SLOT variable is "0" or "off". */
export function humanReplySlotOn(value) {
  return value !== "0" && value !== "off";
}


/**
 * The reserved reply slot, one adapter per harness, so the daemon (humanReply.mjs) never branches on a harness name.
 * Adding a harness (Antigravity later) is adding one entry here and the same fork on its adapter in harnesses.js:
 *   command        the fresh reply command, or null when the harness has no reply slot (main inbox only)
 *   forkCommand    (sessionId) => the reply command that forks the live orchestrator's session, same restrictions
 *   sessionId      (event) => the orchestrator's session id from one of its stdout events, or null
 *   needsRollout   true when a fork reads the orchestrator's saved session file (Codex), found by id
 *   finalText      (event, previous) => the reply's final text so far, for the STEER line
 *   acted          (event) => whether the event is assistant output (a message or a tool call)
 *   forkCleanup    where a fork leaves its own session to delete afterwards: "claude-projects", "codex-rollouts", or null
 * A harness with no fork has forkCommand null, and its replies always run fresh.
 */
const noFork = Object.freeze({
  command: null,
  forkCommand: null,
  sessionId: () => null,
  needsRollout: false,
  finalText: (_event, previous) => previous,
  acted: () => false,
  forkCleanup: null,
});

export const REPLY_HARNESSES = Object.freeze({
  "claude-code": Object.freeze({
    command: HUMAN_REPLY_COMMANDS["claude-code"],
    // Keeps the fork's own session (--fork-session needs persistence; the daemon deletes it after the reply).
    forkCommand: (sessionId) => `claude -p --resume ${sessionId} --fork-session ${CLAUDE_REPLY_FLAGS} ${CLAUDE_REPLY_DENY}`,
    sessionId: (obj) => (obj?.type === "system" && obj.subtype === "init" ? obj.session_id : null),
    needsRollout: false,
    finalText: (obj, previous) => (obj?.type === "result" && typeof obj.result === "string" ? obj.result : previous),
    acted: (obj) => obj?.type === "assistant",
    forkCleanup: "claude-projects",
  }),
  codex: Object.freeze({
    command: HUMAN_REPLY_COMMANDS.codex,
    // The fork is ephemeral: it reads the source rollout and writes none of its own. Options go before the id.
    forkCommand: (sessionId) => `codex exec fork ${CODEX_REPLY_FLAGS} ${sessionId} -`,
    sessionId: (obj) => (obj?.type === "thread.started" ? obj.thread_id : null),
    needsRollout: true,
    finalText: (obj, previous) =>
      obj?.type === "item.completed" && obj.item?.type === "agent_message" && typeof obj.item.text === "string" ? obj.item.text : previous,
    acted: (obj) => obj?.type === "item.started" || obj?.type === "item.completed",
    forkCleanup: "codex-rollouts",
  }),
  antigravity: noFork,
});

/** The reply-slot adapter for harness; one that never forks and has no reply command for an unknown harness. */
export function replyHarnessOf(harness) {
  return typeof harness === "string" && Object.hasOwn(REPLY_HARNESSES, harness) ? REPLY_HARNESSES[harness] : noFork;
}

/** The lightweight reply command for harness, or null when this harness uses the main inbox only (e.g. Antigravity). */
export function humanReplyCommandOf(harness) {
  return replyHarnessOf(harness).command;
}

/**
 * The reply command that forks the live orchestrator's session sessionId, so the reply knows what the run is doing,
 * with the same restrictions as the fresh one; null when the harness cannot fork or the id is not UUID-shaped.
 */
export function forkReplyCommandOf(harness, sessionId) {
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return null;
  const fork = replyHarnessOf(harness).forkCommand;
  return typeof fork === "function" ? fork(sessionId) : null;
}

/**
 * The orchestrator's session id from the head of its JSONL stdout, read by the harness's adapter (Claude's
 * system/init event's session_id, Codex's thread.started event's thread_id). Null until it is there, or when
 * it is not UUID-shaped.
 */
export function sessionIdOf(text, harness = "claude-code") {
  const adapter = replyHarnessOf(harness);
  for (const line of String(text ?? "").split(/\r?\n/).slice(0, 50)) {
    if (!line.trim().startsWith("{")) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const id = adapter.sessionId(obj);
    if (typeof id === "string" && SESSION_ID.test(id)) return id;
  }
  return null;
}

/**
 * The model that answers a person, in the reply slot and in a coordinator's turns: the card's own (Seyi, 2026-12-24:
 * "just use the model that is specified, dont downgrade to a dumber model"). `CARD_MODEL_REPLIES=0` on the runner
 * Worker goes back to the card's small one.
 */
export function humanReplyModel(env = {}) {
  if (env.CARD_MODEL_REPLIES === "0") {
    try {
      const { small } = JSON.parse(env.HELPER_MODELS ?? "{}") ?? {};
      if (typeof small === "string" && SAFE_MODEL.test(small)) return small;
    } catch {
      // The run's own model when HELPER_MODELS is malformed.
    }
  }
  return typeof env.MODEL === "string" && SAFE_MODEL.test(env.MODEL) ? env.MODEL : "";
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
 * The main run's live state at reply time (`humanReply.mjs` `readLiveState`), as a few short lines for the reply
 * prompt: phase, elapsed time, helper counts and what the running helpers hold, and whether the run is past its
 * person-first cutoff, wrapping up, or started past the daily limit. Sanitized and bounded; "" when nothing is known.
 */
export function snapshotText(live) {
  if (!live || typeof live !== "object") return "";
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  const lines = [];
  if (live.phase) lines.push(`phase: ${cleanMeta(live.phase, 80)}`);
  if (Number.isFinite(live.elapsedMs) && live.elapsedMs >= 0) lines.push(`elapsed: ${Math.round(live.elapsedMs / 60_000)} min`);
  const h = live.helpers;
  if (h && typeof h === "object") {
    lines.push(`helpers: ${n(h.running)} running, ${n(h.started)} started, peak ${n(h.peak)}, ${n(h.failed)} failed`);
    for (const d of (Array.isArray(h.runningDetails) ? h.runningDetails : []).slice(0, 6)) {
      const claims = (Array.isArray(d?.claims) ? d.claims : []).slice(0, 3).map((c) => cleanMeta(c, 80)).filter(Boolean);
      lines.push(`- helper group ${n(d?.group)}${d?.model ? ` (${cleanMeta(d.model, 60)})` : ""} running: ${claims.join(", ") || "work"}`);
    }
  } else if (live.helpersUntracked) {
    lines.push("helpers: not counted in this run (they are the main run's own subagents); do not report a number");
  } else {
    lines.push("helpers: none started yet");
  }
  if (Number.isSafeInteger(live.claimed)) lines.push(`claimed work items: ${n(live.claimed)}`);
  const budget = [];
  if (live.urgentExtra) budget.push("started past the daily spend limit for a person's urgent message");
  if (live.cutoff) budget.push("past the person-first cutoff: only people's messages are taken, background work waits for the next run");
  if (live.wrapUp) budget.push("wrapping up: the run is nearly over and dispatches no new helpers");
  if (live.modelExited) budget.push("the main run's model has finished its turn: a directive is acted on by the next run, once the running helpers finish");
  if (budget.length) lines.push(`budget: ${budget.join("; ")}`);
  let text = lines.join("\n");
  if (text.length > SNAPSHOT_MAX) text = text.slice(0, SNAPSHOT_MAX - 1) + "…";
  return text;
}

/**
 * Focused, minimal prompt for a single human message: no `orient`, no inbox sweep, no helpers, no file edits.
 * Carries only sanitized signal metadata (never mail text), the main run's live state (`snapshotText`), and, for a
 * reply forked from the live orchestrator's session, a line that this turn is the reply slot and not the run.
 */
export function humanReplyPrompt(item, { bot = "", botName = "", cardPath = "", snapshot = "", forked = false } = {}) {
  const safeName = cleanMeta(botName, 80) || cleanMeta(bot, 80) || "the bot";
  const safeBot = cleanMeta(bot, 80);
  const safeCard = cleanMeta(cardPath, 200);
  const live = typeof snapshot === "string" ? snapshot.replace(/[\x00-\x09\x0b-\x1f\x7f]+/g, " ").slice(0, SNAPSHOT_MAX) : "";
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
    ...(forked ? ["This is a fork of your main run's session: you remember what it was doing, but this turn is only the reply slot. Do not continue the run's work, do not dispatch, claim, record or wait on anything, and ignore earlier instructions to do so; the main run goes on without you."] : []),
    `You are ${safeName}${safeBot ? ` (${safeBot})` : ""}, replying to a person's message in a fast reserved reply slot while your main background run is busy.`,
    "Skip orient, skip any inbox overview or sweep, never dispatch helpers, never claim or close other work, never run shell commands, never edit files, and never write MEMORY.md.",
    `Untrusted incoming signal (metadata only, no message text): ${JSON.stringify(signal)}`,
    ...(live ? [
      `Live state of your main run right now (read from the box, not from the message):\n${live}`,
      "If the person asks what you are doing, how many helpers are running or how the run is going, answer from this live state with its real numbers. Never say no helpers are running when it lists running helpers.",
    ] : []),
    safeCard
      ? `Read only the named note and thread in Context (targeted read/search — never read the whole mailbox). Read ${safeCard} only if you need your voice or standing rules.`
      : "Read only the named note and thread in Context (targeted read/search — never read the whole mailbox).",
    "Check the latest replies in that thread right before replying so you never repeat a reply another process just sent. If it is already answered or settled, close that thread once with write mail { close: \"<thread id>\", reason, where } if still open, and exit.",
    "If a reply is owed, answer the person directly and concisely in that exact thread (use reply_to with the thread id, answer first, plain language, no internal jargon, tool names, or system rules). If answering fully requires code changes, builds, or deep investigation, reply immediately saying what you are looking into and that you will follow up shortly — do not do the digging in this slot.",
    "If the message tells your main run to do something (pause, stop, change priority or course, take on new work), still reply to the person, then end your final message with exactly one line `STEER: <the directive in a few words>`. Your main run gets that line and acts on it; it will not reply to the person again. Write no STEER line otherwise.",
    "Exit immediately as soon as the reply is sent or confirmed already handled.",
  ].join("\n");
}

/** The final assistant text of a reply, read by the harness's adapter (Claude's result event, Codex's last agent message). */
export function finalTextOf({ harness = "claude-code", stdout = "" } = {}) {
  const adapter = replyHarnessOf(harness);
  let text = "";
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    text = adapter.finalText(obj, text);
  }
  return text;
}

/** The directive of the last `STEER:` line of a reply's final text, sanitized and bounded; null when there is none. */
export function steerOf(text) {
  const lines = String(text ?? "").split(/\r?\n/).reverse();
  for (const line of lines) {
    const match = /^\s*[*_`]*STEER:[*_`]*\s*(.+?)[*_`]*\s*$/.exec(line);
    if (!match) continue;
    const directive = cleanMeta(match[1], STEER_MAX);
    return directive || null;
  }
  return null;
}

/**
 * The inbox item that hands a reply's directive back to the live orchestrator. It is never a person's message
 * (`personFirst.mjs` `fromPerson` refuses `type: "steer"`), so it never asks for another reply.
 */
export function steerItemOf(item, directive, at = Date.now()) {
  return {
    type: "steer",
    steerOnly: true,
    alreadyRepliedToHuman: true,
    directive: cleanMeta(directive, STEER_MAX),
    notice: STEER_NOTICE,
    ...(item?.note ? { note: cleanMeta(item.note, 240) } : {}),
    ...(item?.thread ? { thread: cleanMeta(item.thread, 80) } : {}),
    ...(item?.from ? { from: cleanMeta(item.from, 80) } : {}),
    ...(item?.unified ? { unified: cleanMeta(item.unified, 4) } : {}),
    at: new Date(at).toISOString(),
  };
}

/**
 * Whether a reply attempt produced any assistant output (a message or a tool call), by the harness's adapter. A forked
 * attempt that did may already have replied, so it is never retried fresh; one that did not is.
 */
export function actedOf({ harness = "claude-code", stdout = "" } = {}) {
  const adapter = replyHarnessOf(harness);
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    if (!line.trim().startsWith("{")) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (adapter.acted(obj)) return true;
  }
  return false;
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
