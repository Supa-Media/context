// A run uses one registered adapter. Only static code supplies shell fragments.
// The runner owns grants, environment setup, inbox delivery, snapshots and teardown.
import { prepareGoogle } from "./agy-box.js";
import { emitAntigravityDiagnostic } from "./agyDiagnostics.js";
import { CODEX, CODEX_ORCHESTRATOR, codexSetup } from "./codex.js";
import { AGY_HOME, AGY_RUN, AGY_USER, COORDINATOR_SCRIPT, RUN_DIR, SYSTEM_BUNDLE } from "./container.js";
import { promptOf, googlePrompt } from "./prompts.js";
import { claudeCodeEventsOf, codexEventsOf, googleEventsOf } from "./readers.js";
import { HUMAN_ACTIVE, HUMAN_DONE, HUMAN_INBOX, HUMAN_LOCK, HUMAN_STOP, STOP_WAIT_SECONDS, forkReplyCommandOf, humanReplyCommandOf, replyHarnessOf } from "./humanReplyPlan.mjs";

/**
 * How long before the model's stop the helper pool stops helpers still running: 5 minutes, or a tenth of a short run.
 * Stopped at the stop itself, the run's last steps (`work end` up to 105 s, the secret check up to 90 s) began only
 * then, past the runner's 2-minute grace, and a helper still running was SIGKILLed with no result kept.
 */
export const HELPER_STOP_LEAD_SECONDS = 5 * 60;
export function helperStopLead(seconds) {
  return Math.min(HELPER_STOP_LEAD_SECONDS, Math.floor((Number(seconds) || 0) / 10));
}

// Start only after provider setup, so children inherit this run's scoped
// environment. No task, model or credential is interpolated into the script.
function withPool(helper, main, seconds, humanHarness = null) {
  const humanCommand = humanHarness ? humanReplyCommandOf(humanHarness) : null;
  return [
    'if [ "${UNIFIED_INBOX:-0}" = 1 ]; then',
    // Helpers still running are stopped helperStopLead() before `timeout` stops the model, whether or not it has
    // ended its turn (`work` says wrap up at 110 minutes), so their last report is kept and the run's last steps
    // finish inside the runner's grace (helperPool.mjs).
    `  export POOL_DEADLINE_MS=$(( ($(date +%s) + ${Number(seconds) || 0} - ${helperStopLead(seconds)}) * 1000 ))`,
    "  node /usr/local/lib/helperPool.mjs '" + helper.replaceAll("'", "'\\''") + "' &",
    '  pool=$!',
    'fi',
    ...(humanCommand ? [
      'if [ "${HUMAN_REPLY_SLOT:-0}" = 1 ]; then',
      `  mkdir -p ${HUMAN_INBOX} ${HUMAN_ACTIVE} ${HUMAN_DONE}`,
      `  ( flock -n 9 || exit 0; exec node /usr/local/lib/humanReply.mjs '${humanHarness}' '${humanCommand.replaceAll("'", "'\\''")}' ) 9>${HUMAN_LOCK} &`,
      '  human_slot=$!',
      'fi',
    ] : []),
    main,
    'status=$?',
    'if [ "${UNIFIED_INBOX:-0}" = 1 ]; then',
    '  echo "$status" > /tmp/botrun/model-exit',
    '  if ! wait "$pool"; then',
    '    touch /tmp/botrun/pool-failed /tmp/botrun/continue',
    '    if [ "$status" = 0 ]; then status=75; fi',
    '  fi',
    'fi',
    // The slot outlives the main session: helpers can work on long after it, and a person who writes then is answered
    // by the slot, not left in an inbox nobody reads until the run ends. It stops once the last helper is done.
    ...(humanCommand ? [
      'if [ -n "${human_slot:-}" ]; then',
      `  touch ${HUMAN_STOP}`,
      `  ( sleep ${STOP_WAIT_SECONDS}; kill -TERM "$human_slot" 2>/dev/null || true ) &`,
      '  human_killer=$!',
      '  wait "$human_slot" 2>/dev/null || true',
      '  kill "$human_killer" 2>/dev/null || true',
      '  wait "$human_killer" 2>/dev/null || true',
      'fi',
    ] : []),
    'exit "$status"',
  ].join("\n");
}

/** A coordinator's main process (SUPA-325), the same loop for every harness that has one (`coordinatorModels.mjs`). */
const coordinatorLoop = (seconds) => `  timeout --kill-after=30 ${seconds} node ${COORDINATOR_SCRIPT} > ${RUN_DIR}/out.jsonl 2> ${RUN_DIR}/err.log < /dev/null`;

const claude = {
  prompt: promptOf,
  readEvents: claudeCodeEventsOf,
  // The reserved reply slot forks this harness's live orchestrator session for a mid-run reply (humanReply.mjs);
  // null when it cannot. Same adapter table as humanReplyPlan.mjs REPLY_HARNESSES.
  fork: Object.freeze({
    command: (sessionId) => forkReplyCommandOf("claude-code", sessionId),
    supported: typeof replyHarnessOf("claude-code").forkCommand === "function",
  }),
  probe: 'timeout 50 claude -p "Reply only OK" --model "$MODEL" --tools "" --max-turns 1',
  // HELPER_SESSION names or reopens a coordinator thread's session (`threadRecords.mjs`); unset, as before.
  helper: 'claude -p ${HELPER_SESSION:-} --output-format stream-json --verbose --model "$MODEL" --mcp-config /tmp/botrun/mcp.json --strict-mcp-config --permission-mode bypassPermissions --max-turns 150 --disallowedTools Agent Task ScheduleWakeup CronCreate ${HELPER_SETTINGS:+--settings "$HELPER_SETTINGS"}',
  // A coordinator (SUPA-325) is a loop that wakes the model for one short turn at a time and sleeps between them, so
  // it answers people itself for as long as a thread runs, and has no reply slot beside it.
  command: seconds => [
    'if [ "${COORDINATOR:-0}" = 1 ]; then',
    "(\n" + withPool(claude.helper, coordinatorLoop(seconds), seconds) + "\n)",
    "else",
    claude.session(seconds),
    "fi",
  ].join("\n"),
  session: seconds => "(\n" + withPool(claude.helper,
    `  timeout --kill-after=30 ${seconds} claude -p "$(cat ${RUN_DIR}/prompt.txt)" --output-format stream-json --verbose --model "$MODEL"` +
    ` --agents "$AGENTS" --mcp-config ${RUN_DIR}/mcp.json --strict-mcp-config --permission-mode bypassPermissions --max-turns 150` +
    ` > ${RUN_DIR}/out.jsonl 2> ${RUN_DIR}/err.log < /dev/null`, seconds, "claude-code") + "\n)",
};

const codex = {
  capability: "codex",
  unavailable: "codex unavailable",
  retry: () => "Reconnect ChatGPT or switch back to Claude Code. Work is waiting.",
  prompt: args => (args.unified ? "Context tools are under mcp__context. " : "Use Codex subagents for helpers. Context tools are under mcp__context. ") + promptOf(args),
  readEvents: codexEventsOf,
  // The reserved reply slot forks this harness's live orchestrator session for a mid-run reply (humanReply.mjs);
  // null when it cannot. Same adapter table as humanReplyPlan.mjs REPLY_HARNESSES.
  fork: Object.freeze({
    command: (sessionId) => forkReplyCommandOf("codex", sessionId),
    supported: typeof replyHarnessOf("codex").forkCommand === "function",
  }),
  probe: codexSetup(false) + '\ntimeout 50 ' + CODEX + ' "Reply only OK. Do not use tools."',
  // A coordinator's thread keeps its session, so it can be reopened (`threadRecords.mjs` sets these); any other is ephemeral.
  helper: CODEX.replace("multi_agent=true", "multi_agent=false").replace("codex exec", "codex exec ${HELPER_RESUME:-}").replace("--ephemeral", "${HELPER_EPHEMERAL---ephemeral}") + " ${HELPER_SESSION:-} -",
  command: seconds => [
    "(",
    codexSetup(true),
    'if [ "${COORDINATOR:-0}" = 1 ]; then',
    withPool(codex.helper, coordinatorLoop(seconds), seconds),
    "fi",
    withPool(codex.helper, `timeout --kill-after=30 ${seconds} ${CODEX_ORCHESTRATOR} - < ${RUN_DIR}/prompt.txt > ${RUN_DIR}/out.jsonl 2> ${RUN_DIR}/err.log`, seconds, "codex"),
    ")",
  ].join("\n"),
};

const antigravity = {
  capability: "antigravity",
  unavailable: "antigravity unavailable",
  retry(log) {
    emitAntigravityDiagnostic(log, "eligibility", "failed", "setup_unavailable");
    return "Check Google Antigravity setup. Work is waiting.";
  },
  env: { GRPC_DEFAULT_SSL_ROOTS_FILE_PATH: SYSTEM_BUNDLE },
  prompt: args => googlePrompt(args.bot, args.cardPath, args),
  readEvents: googleEventsOf,
  // The reserved reply slot forks this harness's live orchestrator session for a mid-run reply (humanReply.mjs);
  // null when it cannot. Same adapter table as humanReplyPlan.mjs REPLY_HARNESSES.
  fork: Object.freeze({
    command: (sessionId) => forkReplyCommandOf("antigravity", sessionId),
    supported: typeof replyHarnessOf("antigravity").forkCommand === "function",
  }),
  validate({ run, unified, log, repoDenied }) {
    const denied = !unified ? "unified_required" : !run.profile ? "profile_missing" : repoDenied ? "repo_denied" : null;
    emitAntigravityDiagnostic(log, "eligibility", denied ? "failed" : "ok", denied ?? "eligible");
    if (denied) throw Error("Invalid Antigravity run");
  },
  onContainer(log, ok) {
    emitAntigravityDiagnostic(log, "container", ok ? "ok" : "failed", ok ? "eligible" : "container_start_failed");
  },
  async authenticate(container, run, log) {
    const ready = await prepareGoogle(container, run.profile, run.model, (stage, outcome, reason) =>
      emitAntigravityDiagnostic(log, stage, outcome, reason));
    if (!ready) throw Error("Restore failed");
  },
  helper: `sudo -n -u agy ${AGY_RUN} helper`,
  command: seconds => "(\n" + withPool(antigravity.helper,
    `timeout --kill-after=30 ${seconds} sudo -n -u agy ${AGY_RUN} > ${RUN_DIR}/out.jsonl 2> /dev/null < /dev/null`, seconds) + "\n)",
  cleanUser: AGY_USER,
  clean: [`timeout 90 node /usr/local/lib/agy-profile.mjs clean ${AGY_HOME} || exit 4`],
  verifyClean: [`if [ -e ${AGY_HOME} ] || [ -L ${AGY_HOME} ]; then exit 4; fi`],
};

export const harnesses = Object.freeze({ "claude-code": claude, codex, antigravity });
export const capabilities = Object.freeze({
  ...Object.fromEntries(Object.values(harnesses).filter(a => a.capability).map(a => [a.capability, true])),
  // Holds an OpenRouter key to the model and companies the gateway chose; one that doesn't say so is given no such key.
  openRouter: true,
});

// Older gateway payloads omit the harness. An explicit unknown name must never launch Claude.
export function harnessOf(id = "claude-code") {
  return typeof id === "string" && Object.hasOwn(harnesses, id) ? harnesses[id] : null;
}

export function validateLaunch(adapter, { run, unified, env, secrets, log }) {
  const repoDenied = unified && env.REPOS && !["github.com", "api.github.com"].every(host =>
    secrets.some(s => s.host === host && s.header === "Authorization"));
  adapter.validate?.({ run, unified, log, repoDenied });
  if (repoDenied) throw Error("Missing repository grant");
}

export function retryMessage(skip, log) {
  if (skip === "repository unavailable") return "Check repository access for this environment. Work is waiting.";
  if (skip === "workspace busy") return "Context was busy. Work is waiting and will try again.";
  if (skip === "models unread") return "Context couldn't read OpenRouter's models. Work is waiting and will try again.";
  // Its companies can be gone for a minute, and a routine or a wake has no other copy, so the work waits.
  if (skip === "no model") return "The bot's model isn't on offer at OpenRouter right now. Work is waiting: pick another model in its Run settings, or it will try again.";
  // A card Context could not match to its person (a moved folder, a card mid-edit) is no reason to drop the bot's work:
  // the queue is kept and tried again with backoff. Dropping it left managed bots silent until new mail came (the
  // Areas move, 2026-12-16: Steve Jobs, Urkel and Tex Worker stopped for hours after the card lookup was fixed).
  if (skip === "not their bot") return "Context couldn't match the bot's card to its person. Work is waiting and will try again.";
  return skip && Object.values(harnesses).find(a => a.unavailable === skip)?.retry(log);
}
