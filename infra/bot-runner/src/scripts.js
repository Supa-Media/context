/**
 * The commands a run and a Claude sign-in send into the container, and the parsing of what comes back. Kept apart
 * from the Durable Object so they can be tested without Cloudflare.
 *
 * Google uses a temporary on-disk profile. Token-backed model credentials, the run's Context grant and the environment's
 * network secrets are added to its requests by Cloudflare's outbound intercepts (`egressPlan.js`), and the harness
 * reads placeholders under their names (the MCP config names the grant as `${CONTEXT_TOKEN}`, which Claude Code
 * expands when it connects). The environment's repositories, setup script and variables reach the run as environment
 * variables of its one process, never as a command's arguments.
 */

import { helperLimitOf, DEFAULT_HELPER_LIMIT } from "../../../packages/shared/src/botRunner.cjs";
import { parseModelClasses } from "../../../packages/shared/src/modelClasses.cjs";
import botEnvironment from "../../../packages/shared/src/botEnvironment.cjs";
import helperWorktrees from "./helperWorktrees.cjs";
import { RUN_SECONDS } from "./ledger.js";
import { CLOUDFLARE_CA } from "./egressPlan.js";

const { repoOf, validVariableKey } = botEnvironment;

import { codexFailure } from "./codexFailure.js";
import { codexTokens } from "./codexUsage.mjs";
import { streamUsage } from "./streamUsage.js";
import { BOX_UI } from "./browser.js";
import { HOME, RUN_DIR, SYSTEM_BUNDLE } from "./container.js";
import { harnessOf } from "./harnesses.js";
export { BOT_USER, AGY_USER, HOME, PATH, AGY_HOME, SYSTEM_BUNDLE } from "./container.js";
import { helperAgentsOf } from "./prompts.js";
import { coordinatorPromptOf } from "./coordinatorPrompt.js";
import { reliableAsksOf } from "./reliableAsks.js";
import { wakePromptOf, wokenIn } from "./wakePrompt.js";
import { personFirstOn } from "./personFirst.mjs";
import { workLine } from "./workSignal.js";
import { HUMAN_ACTIVE, HUMAN_INBOX, STEERS, humanReplySlotOn } from "./humanReplyPlan.mjs";
export { promptOf, googlePrompt, helperAgentsOf } from "./prompts.js";

// Use one normalized capacity for the prompt, ledger, and process supervisor.
export function orchestrationEnv(adapter, who, run, unified, scope = null, personFirst = true, helperWorktrees = true) {
  const botName = run.botName ?? who.botName;
  const cardPath = run.cardPath ?? "";
  const helperLimit = helperLimitOf(run.helperLimit) ?? DEFAULT_HELPER_LIMIT;
  const standing = run.coordinator === true ? coordinatorPromptOf({ bot: who.bot, botName: botName ?? who.bot, cardPath, helperLimit, harness: run.harness }) : adapter.prompt({ bot: who.bot, unified, helperLimit, botName, cardPath, scope, personFirst, helperWorktrees });
  // A run started for the work its bot already has says why, and how to unblock each kind of it (`wakePrompt.js`).
  const woken = scope ? "" : wakePromptOf(run.wakePlan);
  return {
    INBOX_BOT: who.bot,
    INBOX_BOT_NAME: botName ?? who.bot,
    INBOX_CARD_PATH: cardPath,
    INBOX_HELPER_LIMIT: String(helperLimit),
    // The small, medium and large models a helper starts on (`modelClasses.cjs`); none, and every helper runs MODEL.
    HELPER_MODELS: JSON.stringify(parseModelClasses(JSON.stringify(run.modelClasses ?? null)) ?? {}),
    UNIFIED_INBOX: unified ? "1" : "0",
    HELPER_NOTES_CARD: cardPath,
    HELPER_NOTES: run.helperNotes === false ? "0" : "1",
    HELPER_HARNESS: run.harness ?? "claude-code",
    // SUPA-325: the runner sets `run.coordinator` to whether this run is a coordinator's (`coordinatorOn`).
    COORDINATOR: run.coordinator === true ? "1" : "0",
    COORDINATOR_HOME,
    PROMPT: woken ? `${standing}\n\n${woken}` : standing,
    // A fast run's scope (SUPA-309): `work.mjs` lists only these people's threads and refuses dispatch.
    RUN_SCOPE: scope ? JSON.stringify(scope) : "",
    // A run started past the daily limit for a person's urgent message (`runner.js` `urgentExtra`): the reply slot's
    // live-state snapshot says so (`humanReply.mjs` `readLiveState`).
    RUN_URGENT_EXTRA: run.urgentExtra === true ? "1" : "0",
    // The rows a timed wake named: `work.mjs` lists the waiting ones too, for this run to unblock.
    RUN_WOKEN: woken ? wokenIn(run.wakePlan) : "",
    AGENTS: helperAgentsOf(botName, unified, cardPath, personFirst, helperWorktrees),
  };
}

/**
 * The coordinator's own folder: its session's record and the tasks it made (`coordinator.mjs`, `coordinatorLedger.mjs`).
 * In the bot's home, so it is part of the kept workspace, and outside ~/work, so no repository's files are read there.
 */
export const COORDINATOR_HOME = `${HOME}/.coordinator`;

/** SUPA-501's prompt wording follows the same switch as the runner: on unless the Worker variable is "0" or "off". */
export function helperWorktreesOn(value) {
  return !helperWorktrees.worktreesOff(value);
}

/**
 * The run's RESTART_RETRY (`work.mjs` `RESTART_RETRY_DELAYS_MS`), from the Worker's variable of the same name: on
 * unless it is "0" or "off" (SUPA-242, piece 4). Only "1" or "0" reaches the container.
 */
export function restartRetryOf(value) {
  // The same on-unless-"0"-or-"off" reading serves HEAVY_LOCK.
  return value === "0" || value === "off" ? "0" : "1";
}

/**
 * SUPA-317's switch for one run: on unless the runner Worker's HELPER_CLASSES is "0" or "off" (the fast rollback), or
 * the gateway sent `helperClasses: false` (the `runner.helper-classes` flag off for the bot's person). A payload from an
 * older gateway, with no field, is on. Only "1" or "0" reaches the box.
 */
export function helperClassesOf(worker, run) {
  if (restartRetryOf(worker?.HELPER_CLASSES) === "0") return "0";
  return run?.helperClasses === false ? "0" : "1";
}

/**
 * SUPA-501's checkout cap: the runner Worker's HELPER_WORKTREE_MAX_MIB when it is a positive whole number of MiB, or
 * undefined for the box's own default (2048). A value from an environment's variables never reaches the box
 * (`botEnvironment.cjs` reserves the HELPER_WORKTREE* keys).
 */
export function helperWorktreeMaxMiBOf(worker) {
  const parsed = helperWorktrees.parseMaxMiB(worker?.HELPER_WORKTREE_MAX_MIB);
  return parsed === null ? undefined : String(parsed);
}

const INBOX = `${RUN_DIR}/inbox`;
/** The longest an environment's setup script runs before the bot starts anyway. */
export const SETUP_SECONDS = 600;
/** Repositories are cloned in this long, or the run goes on without them. */
export const CLONE_SECONDS = 300;

/**
 * What `gh` is started with: the runner's outbound intercept replaces its Authorization header with the run's
 * installation token (`apps/mcp/src/botRunner/github.js`), so the container never holds the token.
 */
export const GH_TOKEN_PLACEHOLDER = "placeholder-injected";

const GIT_NAME = /^[^\u0000-\u001f\u007f<>]{1,64}$/;
const GIT_EMAIL = /^[A-Za-z0-9._%+[\]-]{1,100}@[A-Za-z0-9.-]{1,100}$/;

/**
 * The run's git and gh environment: commits by the bot (`gitIdentity`, from the gateway: the bot's name and its App's
 * noreply address), `gh` able to start, and git never waiting on a password prompt. Nothing here is secret.
 */
export function gitEnvOf(gitIdentity) {
  const base = { GH_TOKEN: GH_TOKEN_PLACEHOLDER, GIT_TERMINAL_PROMPT: "0" };
  const name = gitIdentity?.name;
  const email = gitIdentity?.email;
  if (typeof name !== "string" || typeof email !== "string" || !GIT_NAME.test(name) || !GIT_EMAIL.test(email)) return base;
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, ...base };
}
const LOGIN_DIR = "/tmp/login";

/** The MCP config for one run: Context, with the run's grant read from the environment. */
export function mcpConfigOf(mcpUrl) {
  return JSON.stringify({
    mcpServers: {
      context: { type: "http", url: mcpUrl, headers: { Authorization: "Bearer ${CONTEXT_TOKEN}" } },
    },
  });
}

/**
 * Prints the asks that arrived since its last call, one JSON line each, waiting up to its first argument in seconds
 * (default 120) for one; prints `none` when nothing came. Each ask is printed once.
 */
const NEXT_ASKS = [
  "#!/bin/bash",
  `mkdir -p ${INBOX} ${RUN_DIR}/taken`,
  'end=$((SECONDS + ${1:-120}))',
  "shopt -s nullglob",
  "while :; do",
  `  files=(${INBOX}/*.json)`,
  '  if [ ${#files[@]} -gt 0 ]; then',
  `    for f in "\${files[@]}"; do cat "$f"; echo; mv "$f" ${RUN_DIR}/taken/; done`,
  "    exit 0",
  "  fi",
  '  if [ $SECONDS -ge $end ]; then echo none; exit 0; fi',
  "  sleep 2",
  "done",
].join("\n");

/** Puts one ask in the inbox from `ITEM` (never an argument); the orchestrator's `next-asks` picks it up. */
export function inboxCommand() {
  return ["bash", "-c", `mkdir -p ${INBOX} && f=${INBOX}/$(date +%s%N)-$RANDOM && printf '%s' "$ITEM" > "$f.tmp" && mv "$f.tmp" "$f.json"`];
}

/**
 * Prints the asks nobody took, one JSON line each, so the next run gets them, and a `cutoff` line when a run past its
 * short-run cutoff held background work back for the next run (`personFirst.mjs`). Unseen steers (`type: "steer"`,
 * `alreadyRepliedToHuman`) go too, still marked, so the next run acts on them and never replies for them.
 */
export function leftoverCommand() {
  // A steer the orchestrator never saw (`work.mjs`) goes to the next run once: one carried in already is dropped.
  return ["bash", "-c", `shopt -s nullglob; for f in ${INBOX}/*.json ${HUMAN_INBOX}/*.json ${HUMAN_ACTIVE}/*.json; do cat "$f"; echo; done; for f in ${STEERS}/*.json; do grep -q '"carried":true' "$f" || { cat "$f"; echo; }; done; if [ -e ${RUN_DIR}/continue ]; then echo '{"type":"continuation","unified":"1"}'; fi; if [ -s ${RUN_DIR}/owed ]; then cat ${RUN_DIR}/owed; fi; if [ -e ${RUN_DIR}/cutoff ]; then echo '{"type":"cutoff","unified":"1"}'; fi`];
}

/**
 * Gets the run ready, in the background while the bot starts (Dev, 2026-12-21: a chat reply waited ~60s on pulls and
 * setup it didn't need): each repository cloned shallow into
 * `~/work/<repo>` (or, where a kept workspace already has it, fast-forwarded), then the setup script, as the bot, with
 * its output in `/tmp/botrun/setup.log` and at most `SETUP_SECONDS`. What failed is written to `/tmp/botrun/prepare` for the
 * run's last error, and that file's existence tells the bot preparation is done (`PREPARE_WAIT` in `prompts.js`). GitHub's own sign-in, where there is one, is added by an intercept, so
 * no token is in a URL.
 */
export const PREPARE = [
  "prepared=ok",
  `export GIT_TERMINAL_PROMPT=0`,
  'while IFS= read -r repo; do',
  '  [ -z "$repo" ] && continue',
  '  dir="$HOME/work/${repo##*/}"',
  '  if [ -d "$dir/.git" ]; then',
  `    timeout ${CLONE_SECONDS} git -C "$dir" pull --ff-only --quiet >> ${RUN_DIR}/setup.log 2>&1 || prepared="repos"`,
  "  else",
  `    timeout ${CLONE_SECONDS} git clone --depth 1 --quiet "https://github.com/$repo.git" "$dir" >> ${RUN_DIR}/setup.log 2>&1 || prepared="repos"`,
  "  fi",
  'done <<< "${REPOS:-}"',
  // Code helpers wait for this marker before they get a worktree (`helperPool.mjs`); setup runs after the clones.
  `: > ${RUN_DIR}/repos-ready`,
  'if [ -n "${SETUP:-}" ]; then',
  `  printf '%s\\n' "\${SETUP:-}" > ${RUN_DIR}/setup.sh`,
  `  (cd "$HOME/work" && timeout --kill-after=10 ${SETUP_SECONDS} bash ${RUN_DIR}/setup.sh < /dev/null >> ${RUN_DIR}/setup.log 2>&1)`,
  '  code=$?',
  '  [ $code -ne 0 ] && prepared="setup:$code"',
  "fi",
  `printf '%s' "$prepared" > ${RUN_DIR}/prepare`,
].join("\n");

/**
 * The run's process environment: the gateway's placeholders, the environment's plain variables (never one the run
 * sets itself), the repositories and setup for `PREPARE`, and where the intercepts' CA is, so Node, git, curl and
 * Python trust them. `extra` is the run's own (PATH, HOME, MODEL, ...), which nothing here may replace.
 */
/**
 * `worker` is the runner Worker's own environment: its RESTART_RETRY variable is the off switch for waiting out a
 * deploy's restart at the run's first and last inbox read (`work.mjs`). Set here, not by the caller, so runner.js
 * stays under the architecture check's 700 lines.
 */
export function runEnvOf(run, extra, worker) {
  const environment = run?.environment && typeof run.environment === "object" ? run.environment : null;
  const adapter = harnessOf(run?.harness);
  const variables = {};
  for (const [key, value] of Object.entries(environment?.variables ?? {})) {
    if (validVariableKey(key) && typeof value === "string" && !/[\0\n]/.test(value)) variables[key] = value;
  }
  const repos = (Array.isArray(environment?.repos) ? environment.repos : []).map(repoOf).filter((repo) => repo !== null);
  return {
    ...variables,
    ...(run?.env && typeof run.env === "object" ? run.env : {}),
    NODE_EXTRA_CA_CERTS: CLOUDFLARE_CA,
    SSL_CERT_FILE: SYSTEM_BUNDLE,
    CODEX_CA_CERTIFICATE: SYSTEM_BUNDLE,
    REQUESTS_CA_BUNDLE: SYSTEM_BUNDLE,
    GIT_SSL_CAINFO: SYSTEM_BUNDLE,
    SLOW_INBOX_READ: "1",
    RESTART_RETRY: restartRetryOf(worker?.RESTART_RETRY),
    // SUPA-309's kill switch, the runner Worker's RELIABLE_ASKS: only "1" or "0" reaches the box (`reliableAsks.js`).
    RELIABLE_ASKS: reliableAsksOf(worker),
    // The person-first switch, the runner Worker's PERSON_FIRST: only "1" or "0" reaches the box (`personFirst.mjs`).
    PERSON_FIRST: personFirstOn(worker?.PERSON_FIRST) ? "1" : "0",
    // Reserved parallel human-reply slot (`humanReply.mjs`), on unless "0" or "off".
    HUMAN_REPLY_SLOT: humanReplySlotOn(worker?.HUMAN_REPLY_SLOT) ? "1" : "0",
    // SUPA-309's box-wide build lock (`heavy-lock.sh`) and the code steps it lets run at once (`work.mjs` `buildLimit`):
    // the runner Worker's HEAVY_LOCK, on unless "0" or "off". Only "1" or "0" reaches the box.
    HEAVY_LOCK: restartRetryOf(worker?.HEAVY_LOCK),
    // SUPA-317's helper classes (`heavy-lock.sh`, `budget.mjs`): light helpers and heavy slots, "1" or "0".
    HELPER_CLASSES: helperClassesOf(worker, run),
    // Each helper's own memory limit (`threads.mjs` `threadMemoryLimit`), on unless "0" or "off".
    HELPER_MEMORY_LIMIT: restartRetryOf(worker?.HELPER_MEMORY_LIMIT),
    // Whether a coordinator's threads may message each other (`threadMessages.mjs`), on unless "0" or "off".
    THREAD_MESSAGES: restartRetryOf(worker?.THREAD_MESSAGES),
    // Whether a coordinator's turn is told of a person who writes during it (`midTurnPeople.mjs`), on unless "0" or "off".
    MID_TURN_PEOPLE: restartRetryOf(worker?.MID_TURN_PEOPLE),
    // Whether a coordinator's old threads are kept and can be reopened (`threadRecords.mjs`), on unless "0" or "off".
    THREAD_RESUME: restartRetryOf(worker?.THREAD_RESUME),
    // SUPA-501: each code helper gets its own worktree (`worktrees.mjs`), on unless "0" or "off".
    HELPER_WORKTREES: helperWorktrees.worktreesOff(worker?.HELPER_WORKTREES) ? "0" : "1",
    // SUPA-520: leave full runs to GitHub, the runner Worker's BOT_LEAVE_FULL_RUNS: only "0" turns it off; a note value cannot.
    BOT_LEAVE_FULL_RUNS: worker?.BOT_LEAVE_FULL_RUNS === "0" ? "0" : "1",
    CHECKOUT_TRIAL: "", CHECKOUT_UNTIL: "",
    HELPER_WORKTREE_BASE: `${HOME}/work`,
    ...(helperWorktreeMaxMiBOf(worker) ? { HELPER_WORKTREE_MAX_MIB: helperWorktreeMaxMiBOf(worker) } : {}),
    // Whether work a coordinator leaves is started for it, and a project goes straight on (`keepBusy.mjs`), on unless "0" or "off".
    KEEP_BUSY: restartRetryOf(worker?.KEEP_BUSY),
    // Whether a running thread can be given more, and keeps a project's asks (`threadMore.mjs`), on unless "0" or "off".
    THREAD_MORE: restartRetryOf(worker?.THREAD_MORE),
    // Whether a coordinator's thread may end to wait for GitHub (`waits.mjs`), on unless "0" or "off", or the signals are.
    THREAD_WAITS: restartRetryOf(worker?.COORDINATOR_SIGNALS) === "0" ? "0" : restartRetryOf(worker?.THREAD_WAITS),
    REPOS: repos.join("\n"),
    SETUP: typeof environment?.setup === "string" ? environment.setup : "",
    ...adapter.env,
    ...extra,
    // The runner Worker's HELPER_NOTES at "0" or "off" stops every bot's helper notes, whatever its card says.
    ...(restartRetryOf(worker?.HELPER_NOTES) === "0" ? { HELPER_NOTES: "0" } : {}),
  };
}

/**
 * Run as root once the container is up: adds the intercepts' CA to the system's trust store, so git, curl and every
 * tool reading the system bundle trust the hosts Cloudflare answers for. Node reads it from `NODE_EXTRA_CA_CERTS` too.
 */
export function trustCommand() {
  return ["bash", "-c", `for i in $(seq 1 20); do [ -s ${CLOUDFLARE_CA} ] && break; sleep 0.5; done; [ -s ${CLOUDFLARE_CA} ] || exit 0; cp ${CLOUDFLARE_CA} /usr/local/share/ca-certificates/cloudflare-containers-ca.crt && update-ca-certificates > /dev/null 2>&1`];
}

/** Prints what the run's preparation left: `ok`, `repos` or `setup:<exit>`; nothing when it had none. */
export function prepareCommand() {
  return ["bash", "-c", `cat ${RUN_DIR}/prepare 2>/dev/null || true`];
}

/** The words for a preparation that failed, or null. */
export function prepareErrorOf(text) {
  const status = String(text ?? "").trim();
  if (status === "repos") return "A repository couldn't be cloned or updated. The bot ran without it.";
  const setup = /^setup:(\d+)$/.exec(status);
  if (setup) return setup[1] === "124" || setup[1] === "137" ? "The environment's setup ran out of time. The bot ran anyway." : `The environment's setup failed (exit ${setup[1]}). The bot ran anyway.`;
  return null;
}

/**
 * Starts the orchestrator in the background, after its environment's preparation (`PREPARE`); it writes its output
 * (JSON lines) and exit code under `/tmp/botrun`. The asks already waiting (`ITEMS`, JSON lines) go into its inbox first,
 * as any later mail does.
 */
export function runCommand(harness = "claude-code") {
  const script = [
    "set -u",
    `rm -rf ${RUN_DIR} && mkdir -p ${INBOX} ${RUN_DIR}/taken && cd ${HOME}/work || exit 1`,
    `cat > ${RUN_DIR}/next-asks <<'NEXT_ASKS'`,
    NEXT_ASKS,
    "NEXT_ASKS",
    `chmod +x ${RUN_DIR}/next-asks`,
    `i=0; printf '%s\n' "$ITEMS" | while IFS= read -r line; do [ -n "$line" ] && i=$((i+1)) && printf '%s' "$line" > ${INBOX}/0-$i.json; done`,
    `printf '%s' "$MCP_CONFIG" > ${RUN_DIR}/mcp.json`,
    `printf '%s' "$PROMPT" > ${RUN_DIR}/prompt.txt`,
    'if [ "${UNIFIED_INBOX:-0}" = 1 ]; then',
    `  touch ${RUN_DIR}/continue`,
    `  cat > ${RUN_DIR}/work <<'WORK_CLI'`,
    "#!/bin/bash",
    'case "${1:-}" in wait|snapshot) exec node /usr/local/lib/context-work.mjs "$@";; esac',
    'if [ "${1:-}" = end ]; then exec flock -E 73 -w 90 /tmp/botrun/work.lock node /usr/local/lib/context-work.mjs end; fi',
    'exec flock -w 90 /tmp/botrun/work.lock node /usr/local/lib/context-work.mjs "$@"',
    "WORK_CLI",
    `  chmod +x ${RUN_DIR}/work`,
    "fi",
    "(",
    // SUPA-317: the main run is one light process, counted by its held lock on light.main for as long as it lives.
    `  if [ "\${HELPER_CLASSES:-1}" != 0 ]; then { : >> ${RUN_DIR}/light.main && exec 7< ${RUN_DIR}/light.main && flock -n 7; } 2>/dev/null; fi`,
    '  status=pending',
    '  if [ "${UNIFIED_INBOX:-0}" = 1 ]; then status=$(/tmp/botrun/work start) || status=failed; fi',
    '  if [ "$status" = pending ]; then',
    `  touch ${RUN_DIR}/preparing`,
    // Preparation runs beside the bot, which starts now and waits for it only before work that needs the repos.
    "  (",
    PREPARE.split("\n").map((line) => `    ${line}`).join("\n"),
    "  ) &",
    "  prep=$!",
    // Resolve the setup user's bin before Antigravity changes HOME. Keep image tools first.
    `  mkdir -p ${RUN_DIR}/bin`,
    `  cat > ${RUN_DIR}/bin/box-ui <<'BOX_UI'`,
    BOX_UI,
    "BOX_UI",
    `  chmod +x ${RUN_DIR}/bin/box-ui`,
    `  export PATH="$PATH:${RUN_DIR}/bin:$HOME/.local/bin"`,
    // A failed browser must be visible to the bot without stopping unrelated work.
    `  timeout 15 ${RUN_DIR}/bin/box-ui check >/dev/null 2>&1 || printf '\\nBrowser preflight failed. Retry box-ui check before UI work.\\n' >> ${RUN_DIR}/prompt.txt`,
    ...(harness === "antigravity" ? [`  chmod 0770 ${RUN_DIR} ${INBOX} ${RUN_DIR}/taken && chmod -R g+rwX ${RUN_DIR} 2>/dev/null || true`] : []),
    `  touch ${RUN_DIR}/launched`,
    harnessOf(harness).command(RUN_SECONDS),
    "  code=$?",
    // Its outcome is the run's, so the run doesn't end before it does (each step has its own timeout).
    '  wait "$prep" 2>/dev/null',
    `  if [ ! -s ${RUN_DIR}/model-exit ]; then echo $code > ${RUN_DIR}/model-exit; fi`,
    '  if [ "${UNIFIED_INBOX:-0}" = 1 ]; then',
    '    timeout -k 3 105 /tmp/botrun/work end >/dev/null || {',
    '      result=$?; touch /tmp/botrun/continue; echo end > /tmp/botrun/inbox-stage',
    '      if [ "$result" = 124 ]; then echo timeout > /tmp/botrun/inbox-error; fi',
    '      if [ "$result" = 73 ]; then echo locked > /tmp/botrun/inbox-error; fi',
    '      if [ "$code" = 0 ]; then code=75; fi',
    '    }',
    '  fi',
    '  elif [ "$status" = idle ]; then echo idle > /tmp/botrun/prepare; code=0; else echo start > /tmp/botrun/inbox-stage; code=75; fi',
    secretCheckScript(),
    `  echo $code > ${RUN_DIR}/exit.tmp && mv ${RUN_DIR}/exit.tmp ${RUN_DIR}/exit`,
    ") > /dev/null 2>&1 &",
  ].join("\n");
  return ["bash", "-c", script];
}

/**
 * The run's secrets, by the names a run's environment gives them (`apps/mcp/src/botRunner/credential.js`, `gate.js`).
 * They reach the check as `SECRET_NAMES`, so the run's command names none of them.
 */
export const RUN_SECRETS = ["CONTEXT_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

/**
 * Run after the harness, in its own shell, so the run's secrets are still in its environment: marks `/tmp/botrun/clean`
 * only when none of them is written anywhere under the bot's home. The values reach `grep` through a pipe (`-f`),
 * never as arguments. A check that times out or cannot read a file leaves no mark, so the workspace is not kept
 * (`sweepCommand`). With no secret in the environment (keys injected outside the container) it passes at once.
 */
export function secretCheckScript() {
  return [
    // Context's own source contains the public intercept placeholder. Only the
    // exact placeholder is exempt. A longer value still requires a clean scan.
    `  pats=$(for v in \${SECRET_NAMES:-}; do s="\${!v:-}"; [ "$s" = "${GH_TOKEN_PLACEHOLDER}" ] && continue; [ \${#s} -ge 16 ] && printf '%s\\n' "$s"; done)`,
    `  if [ -z "$pats" ]; then : > ${RUN_DIR}/clean; else timeout 90 grep -rqsF -f <(printf '%s\\n' "$pats") "$HOME"; [ $? -eq 1 ] && : > ${RUN_DIR}/clean; fi; unset pats`,
  ].join("\n");
}

/**
 * Before a workspace is kept (`workspace.js`): exit 3 unless the run's own secret check passed, then delete the run's
 * folder (the MCP config, prompt and output), every temporary file, and any file a harness or tool keeps a credential
 * in. `~/work` and Claude Code's session history (`~/.claude/projects`) stay. Exit 0 only when none of them is left.
 */
/** Runs a harness's separate-user profile cleanup before BOT_USER sweeps the workspace. */
export function cleanCommand(harness) {
  const adapter = harnessOf(harness);
  if (!adapter?.clean?.length || !adapter.cleanUser) return null;
  return [
    "bash",
    "-c",
    [
      `[ -e ${RUN_DIR}/clean ] || exit 3`,
      ...adapter.clean,
      "exit 0",
    ].join("\n"),
  ];
}

export function sweepCommand(harness) {
  const adapter = harnessOf(harness);
  const gone = ["$HOME/.claude/.credentials.json", "$HOME/.claude.json", "$HOME/.git-credentials", "$HOME/.config/gh/hosts.yml"];
  return [
    "bash",
    "-c",
    [
      `[ -e ${RUN_DIR}/clean ] || exit 3`,
      ...(adapter.cleanUser ? [] : adapter.clean ?? []),
      `rm -rf ${RUN_DIR} ${LOGIN_DIR} ${gone.join(" ")} $HOME/.claude.json.backup* 2>/dev/null`,
      "rm -rf /tmp/* /var/tmp/* 2>/dev/null",
      `for f in ${RUN_DIR} ${gone.join(" ")} $HOME/.claude.json.backup*; do [ -e "$f" ] && exit 4; done`,
      ...(adapter.verifyClean ?? []),
      "exit 0",
    ].join("\n"),
  ];
}

/** Preserve the exit-only interface for callers that do not observe progress. */
export function pollCommand(progress = false) {
  const pending = progress
    ? `if [ -s ${RUN_DIR}/prepare ] || [ -e ${RUN_DIR}/launched ]; then echo executing; elif [ -e ${RUN_DIR}/preparing ]; then echo preparing; fi`
    : "true";
  const report = progress ? [
    `if [ -f /tmp/botrun/trial-write-failed ] && [ ! -L /tmp/botrun/trial-write-failed ]; then
      IFS= read -r -n 48 cause < /tmp/botrun/trial-write-failed || :
      case "$cause" in ${helperWorktrees.supervisorCodes.join("|")}) ;; *) cause=stats-write ;; esac
      printf "\ntrial-write-failed %s\n" "$cause"
    fi`,
    'if [ -f /tmp/botrun/helper-stats.json ]; then printf "\nhelpers "; head -c 262144 /tmp/botrun/helper-stats.json; fi',
    `if [ -f ${RUN_DIR}/out.jsonl ] || [ -f ${RUN_DIR}/err.log ]; then printf "\nprobe %s %s %s" "$(stat -c %s ${RUN_DIR}/out.jsonl 2>/dev/null || echo 0)" "$(stat -c %Y ${RUN_DIR}/out.jsonl 2>/dev/null || echo 0)" "$(stat -c %s ${RUN_DIR}/err.log 2>/dev/null || echo 0)"; fi`,
    workLine(),
  ] : [];
  return ["bash", "-c", [`cat ${RUN_DIR}/exit 2>/dev/null || ${pending}`, ...report].join("\n")];
}

/**
 * Prints only the result's counts, never its text. The output is one JSON object a line (`stream-json`, which the
 * transcript is read from too); the result is its last `result` line. `memory` is the box's cgroup peak and limit, its
 * out-of-memory kills, and the largest single helper's resident memory, all in bytes (SUPA-241).
 */
// Runs inside the container. Never return the helper's text, paths, or unchecked fields.
export function trialResult(stats, events) {
  if (stats.trialClosed !== true || typeof stats.trialId !== "string" || !/^[a-f0-9-]{36}$/.test(stats.trialId) || !Number.isSafeInteger(stats.trialPulse)) return;
  const end = events.at(-1);
  const rows = stats.details;
  const code = Array.isArray(rows) ? rows.filter(row => row?.worktreeCwd) : [];
  const proof = {};
  for (const key of ["launched","registered","concurrent","removed","done"]) {
    if (!Number.isSafeInteger(stats.trial?.[key])) return;
    proof[key] = stats.trial[key];
  }
  proof.blocked = stats.trial.blocked !== false;
  const success = end?.type === "result" && end.subtype === "success" && end.is_error === false &&
    (stats.pendingOutside ?? 0) === 0 && stats.running === 0 && stats.failed === 0 && Array.isArray(stats.toolFailures) && Array.isArray(rows) &&
    stats.toolFailures.every(failure => Number.isSafeInteger(failure?.outsideCheckout) &&
      Number.isSafeInteger(failure.outsidePart) && failure.outsidePart > 0 &&
      rows.some(row => row?.group === failure.outsideCheckout && failure.outsidePart <= (row.parts ?? 1) &&
        (!row.worktreeCwd || (Number.isSafeInteger(row.firstCheckoutPart) &&
          row.firstCheckoutPart <= (row.parts ?? 1) && failure.outsidePart < row.firstCheckoutPart)))) &&
    rows.length === stats.started && !proof.blocked &&
    rows.every(row => row?.status === "done" && Number.isSafeInteger(row.trialSuccessfulParts) &&
      row.trialSuccessfulParts > 0 && row.trialSuccessfulParts === (row.parts === undefined ? 1 : row.parts)) &&
    code.length === proof.done && new Set(code.map(row => row.group)).size === code.length &&
    code.every(row => Number.isSafeInteger(row.group) && ["checkout","group"].includes(row.worktreeCwd) && row.worktreeCleanup === "complete");
  return {id:stats.trialId,pulse:stats.trialPulse,proof,success};
}

export function resultCommand(cgroup = "/sys/fs/cgroup") {
  // The Worker is bundled with keep_names, so a function sent by its source can call esbuild's `__name`, which the box lacks.
  const read = `const __name=(target)=>target;const classify=(${codexFailure.toString()});const read=p=>{try{return require("fs").readFileSync(p,"utf8").trim()}catch{return ""}};const events=read("${RUN_DIR}/out.jsonl").split("\\n").map(l=>{try{return JSON.parse(l)}catch{return null}});const o=events.filter(r=>r&&(r.type==="result"||r.type==="turn.completed"||r.type==="turn.failed")).pop()??{};` +
    `const code=read("${RUN_DIR}/model-exit"),stage=read("${RUN_DIR}/inbox-stage"),reason=read("${RUN_DIR}/inbox-error");` +
    `let stats={};try{stats=JSON.parse(read("${RUN_DIR}/helper-stats.json"))??{}}catch{}const usage=o.type==="turn.completed"?(${codexTokens.toString()})(o.usage):(${streamUsage.toString()})(o,events);const usageByModel={...(stats.usageByModel??{"":stats.usage})};const own=typeof o.model==="string"?o.model:"";const others=usageByModel[own]??{};usageByModel[own]=Object.fromEntries(["input_tokens","output_tokens","cache_creation_input_tokens","cache_read_input_tokens"].map(k=>[k,(Number(usage[k])||0)+(Number(others[k])||0)]));for(const key of ["input_tokens","output_tokens","cache_creation_input_tokens","cache_read_input_tokens"]){const count=stats.usage?.[key];if(Number.isSafeInteger(count)&&count>0)usage[key]=(Number(usage[key])||0)+count;}` +
    `const bytes=v=>/^[0-9]{1,15}$/.test(v)?Number(v):undefined;const oom=/^oom_kill ([0-9]{1,9})$/m.exec(read("${cgroup}/memory.events"));const killedNames=()=>{try{const names=[];for(const l of require("child_process").execFileSync("dmesg",{encoding:"utf8",timeout:3000,stdio:["ignore","pipe","ignore"]}).split("\\n")){const m=/Killed process [0-9]+ \\(([A-Za-z0-9_.:-]{1,16})\\)/.exec(l);if(m)names.push(m[1])}return names.length?names.slice(-8):undefined}catch{return undefined}};const kib=Number.isSafeInteger(stats.helperRssPeakKiB)?stats.helperRssPeakKiB:undefined;` +
    `const memory={peak:bytes(read("${cgroup}/memory.peak")),max:bytes(read("${cgroup}/memory.max")),oomKills:oom?Number(oom[1]):undefined,oomKilled:killedNames(),oomVictims:Array.isArray(stats.oomVictims)?stats.oomVictims:undefined,helperPeak:kib!==undefined?kib*1024:undefined};` +
    `const failure=(${terminalFailure.toString()})(o,events,classify,()=>read("${RUN_DIR}/err.log"));` +
    `console.log(JSON.stringify({trialResult:(${trialResult.toString()})(stats,events),memory:Object.values(memory).some(v=>v!==undefined)?memory:undefined,poolFailed:require("fs").existsSync("${RUN_DIR}/pool-failed")||undefined,modelExit:/^[0-9]{1,3}$/.test(code)?Number(code):undefined,inboxStage:["start","end"].includes(stage)?stage:undefined,inboxCode:/^(locked|timeout|changed|unavailable|invalid|network|http-[45][0-9]{2})$/.test(reason)?reason:undefined,usage:Object.keys(usage).length?usage:null,usageByModel,helpers:stats.started!==undefined?[stats.started,stats.peak,stats.failed]:undefined,helpersAllFailed:stats.allFailed===true||undefined,codexFailure:failure?.code,codexCause:failure?.cause,limited:(o.limited===true||(typeof o.result==="string"&&/\\b(hit|reached) your (weekly |daily |session |5-hour |usage )?limit\\b/i.test(o.result))||(typeof o.error==="string"&&/quota|resource.?exhausted|rate.?limit|\\b429\\b/i.test(o.error)))||undefined,subtype:o.subtype??null,is_error:o.is_error===true||o.type==="turn.failed",num_turns:o.num_turns??null,outRows:events.filter(Boolean).length,outTypes:[...new Set(events.filter(Boolean).map(r=>[r.type,r.subtype].filter(v=>typeof v==="string"&&/^[a-z_.]{1,30}$/.test(v)).join("/")))].slice(0,8),outBytes:read("${RUN_DIR}/out.jsonl").length,outKeys:events.filter(Boolean).length<=3?[...new Set(events.filter(Boolean).flatMap(r=>Object.keys(r)))].filter(k=>/^[a-z_]{1,30}$/.test(k)).slice(0,12):undefined,errBytes:read("${RUN_DIR}/err.log").length,errClass:classify(read("${RUN_DIR}/err.log").slice(-2000))}))`;
  return ["bash", "-c", `node -e '${read.replaceAll("'", "'\\''")}' 2>/dev/null || echo '{}'`];
}

/**
 * Why Codex's last turn failed, as `{ code, cause }` from a fixed list. A coordinator's run ends with a row of its own
 * after that turn's (`coordinator.mjs`), which says whether the turn was cut off for running out of time (`cut`); `cause`
 * is then what Codex last ran into while it lasted. Runs only inside the container. Never return error text or tool output.
 */
function terminalFailure(end, events, classify, stderr) {
  const loop = end.type === "result" && typeof end.codexTurn === "string";
  if (end.type !== "turn.failed" && !loop) return;
  const generic = new Set(["empty", "other", "unspecified"]);
  const met = () => {
    for (let i = events.lastIndexOf(end) - 1, first = true; i >= 0; i--) {
      const event = events[i];
      if (typeof event?.type === "string" && event.type.startsWith("turn.")) {
        // The turn's own last row comes before a loop's.
        if (!(end.codexTurn === "failed" && first && event.type === "turn.failed")) return;
        first = false;
      }
      if (event?.type !== "error") continue;
      const code = classify(event.message ?? event.error?.message);
      if (!generic.has(code) && code !== "retry") return code;
    }
  };
  if (end.codexTurn === "cut") return { code: "cut", cause: met() };
  const fallback = classify(end.error?.message ?? end.error);
  if (!generic.has(fallback)) return { code: fallback };
  const code = met();
  if (code) return { code };
  for (const line of stderr().slice(-16384).split("\n").reverse()) {
    if (!/\bERROR\b/i.test(line)) continue;
    const code = classify(line);
    if (!generic.has(code)) return { code };
  }
  return { code: fallback };
}

/** JSON lines back to items; anything unreadable is dropped. */
export function itemsOf(text) {
  return String(text)
    .split("\n")
    .map((line) => {
      try {
        const item = JSON.parse(line);
        return item && typeof item === "object" && typeof item.type === "string" ? item : null;
      } catch {
        return null;
      }
    })
    .filter((item) => item !== null);
}

export function parseResult(text) {
  try {
    const value = JSON.parse(String(text).trim().split("\n").pop() || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function parseExit(text) {
  const trimmed = String(text).trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  return Number(trimmed);
}


/**
 * Starts `claude setup-token` in a terminal (`script`), reading from a pipe so the code can be written to it later.
 * Its screen goes to `/tmp/login/out`, with a wide terminal so the sign-in address is on one line.
 */
export function loginStartCommand() {
  const script = [
    "set -u",
    `rm -rf ${LOGIN_DIR} && mkdir -p ${LOGIN_DIR} && cd ${LOGIN_DIR} && mkfifo in`,
    // Holds the pipe open, so `script` does not see the end of its input before the code is written.
    // Each in a session of its own (`setsid -f`), so nothing that ends the exec that started them reaches them.
    `setsid -f bash -c 'exec sleep 900 > ${LOGIN_DIR}/in' 2> /dev/null`,
    `setsid -f bash -c 'cd ${LOGIN_DIR} && COLUMNS=1000 LINES=50 exec script -qfec \"stty cols \\$COLUMNS rows \\$LINES; claude setup-token\" out < in > /dev/null 2>&1'`,
  ].join("\n");
  return ["bash", "-c", script];
}

export function loginScreenCommand() {
  return ["bash", "-c", `cat ${LOGIN_DIR}/out 2>/dev/null || true`];
}

/** Writes the code Claude showed into the sign-in; it reaches the command as typed, from `CODE`, never an argument. */
export function loginCodeCommand() {
  // Exit 3: the sign-in has stopped, so nothing reads the pipe (writing would wait forever). 124: the write timed out.
  const alive = `grep -qs 'setup[-]token' /proc/[0-9]*/cmdline`;
  // Enter goes a second after the code: a code as long as Claude's (about 90 characters) arrives as a paste, and an
  // Enter inside the paste is taken as part of it, so the sign-in waited forever (Dev, 2026-12-11).
  return ["bash", "-c", `${alive} || exit 3; timeout 5 bash -c 'printf "%s" "$CODE" > ${LOGIN_DIR}/in' || exit 124; sleep 1; timeout 5 bash -c 'printf "\\r" > ${LOGIN_DIR}/in'`];
}

/** Which of the sign-in's known answers its screen shows, for the log: never the screen itself, which holds the code. */
export function loginMarksOf(screen) {
  const text = plainScreen(screen);
  return {
    finishing: /Finishing/i.test(text),
    refused: loginFailedOf(text),
    token: loginTokenOf(text) !== null,
    bytes: text.length,
  };
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function plainScreen(text) {
  return String(text).replace(ANSI, "").replace(/\r/g, "");
}

const SIGN_IN_HOSTS = new Set(["claude.ai", "claude.com", "console.anthropic.com"]);

/** The sign-in address `claude setup-token` shows, or null; only one on Anthropic's own hosts. */
export function loginUrlOf(screen) {
  const match = plainScreen(screen).match(/https:\/\/[^\s"'<>]+\/oauth\/authorize\?[^\s"'<>]+/);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    return SIGN_IN_HOSTS.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The long-lived token `claude setup-token` prints at the end, or null. */
export function loginTokenOf(screen) {
  const match = plainScreen(screen).match(/sk-ant-oat01-[A-Za-z0-9_-]{20,}/);
  return match ? match[0] : null;
}

/** Whether the sign-in said the code was wrong. */
export function loginFailedOf(screen) {
  // The sign-in draws spaces as cursor moves, so words run together once they are stripped ("Pastecodehere").
  return /OAuth\s*error|wasn't\s*accepted|invalid|expired|failed/i.test(plainScreen(screen));
}
