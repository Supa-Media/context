/**
 * The commands `texHelpers.js` sends into a bot's box for the helpers Tex asked for, and the reading of what comes back.
 * The box is untrusted: every field is checked and cut here before it is kept. The box's side is `texPool.mjs`.
 */
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { BOX_UI } from "./browser.js";
import { codexSetup } from "./codex.js";
import { HOME, RUN_DIR } from "./container.js";
import { harnessOf } from "./harnesses.js";
import { PREPARE, secretCheckScript } from "./scripts.js";
import { usageCost } from "./ledger.js";

const { modelOf } = botRunner;

const POOL = "/usr/local/lib/texPool.mjs";
/** The harnesses a helper of Tex's runs on here. Antigravity's runs as another user, so its messages and stop have no way in. */
export const HELPER_TOOLS = Object.freeze(["claude-code", "codex"]);

/** Whether the box has the pool: one started from an image of before it does not. */
export const hasPoolCommand = () => ["test", "-e", POOL];

/**
 * Starts the pool in the background: the bot's repositories and setup beside it, as for any run (`scripts.js`
 * `runCommand`), and no main session. The helper's own command reaches the pool as HELPER_COMMAND, never as an argument.
 */
export function poolCommand(harness) {
  return ["bash", "-c", [
    "set -u",
    `rm -rf ${RUN_DIR} && mkdir -p ${RUN_DIR}/tex ${RUN_DIR}/bin && cd ${HOME}/work || exit 1`,
    `printf '%s' "$MCP_CONFIG" > ${RUN_DIR}/mcp.json`,
    "(",
    `  touch ${RUN_DIR}/preparing`,
    "  (",
    PREPARE,
    "  ) &",
    "  prep=$!",
    `  cat > ${RUN_DIR}/bin/box-ui <<'BOX_UI'`,
    BOX_UI,
    "BOX_UI",
    `  chmod +x ${RUN_DIR}/bin/box-ui`,
    `  export PATH="$PATH:${RUN_DIR}/bin:$HOME/.local/bin"`,
    "  (",
    ...(harness === "codex" ? [codexSetup(true)] : []),
    `  touch ${RUN_DIR}/launched`,
    `  exec node ${POOL} run`,
    "  )",
    "  code=$?",
    '  wait "$prep" 2>/dev/null',
    secretCheckScript(),
    `  echo $code > ${RUN_DIR}/exit.tmp && mv ${RUN_DIR}/exit.tmp ${RUN_DIR}/exit`,
    ") > /dev/null 2>&1 &",
  ].join("\n")];
}

export const helperCommandOf = (harness) => harnessOf(harness).helper;

const written = (path, from) => `f=${path} && mkdir -p "$(dirname "$f")" && ${from} > "$f.tmp" && mv "$f.tmp" "$f"`;

/** Hands the pool one helper. The task comes on stdin: a brief can be longer than the environment may hold. */
export const assignCommand = (group) => ["bash", "-c", written(`${RUN_DIR}/tex/${Number(group)}.json`, "cat")];

/** A message for a running helper, as a coordinator's nudge is (`coordinatorLedger.mjs`); written twice, it is one file. */
export const messageCommand = (group, name) => ["bash", "-c", written(`${RUN_DIR}/thread-nudges/${Number(group)}/${name}.json`, `printf '%s' "$MESSAGE"`)];

export const stopCommand = (group) => ["bash", "-c", `mkdir -p ${RUN_DIR}/thread-stop && : > ${RUN_DIR}/thread-stop/${Number(group)}`];
export const reapCommand = (group, ms) => ["node", POOL, "reap", String(Number(group)), String(ms)];
export const readCommand = (groups) => ["node", POOL, "read", groups.map(Number).join(",")];

/** Ends the pool, which has no helper left, and waits for its last step, the check that no secret was written. */
export const finishCommand = () => ["bash", "-c", `[ -e ${RUN_DIR}/model-exit ] || echo 0 > ${RUN_DIR}/model-exit; for i in $(seq 1 280); do [ -e ${RUN_DIR}/exit ] && exit 0; sleep 0.5; done; exit 1`];

// ── What the box said ──

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PULL = /^[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,9}$/;
const REASON = /^[a-z][a-z-]{0,39}$/;
const LIMITED = /\b(?:hit|reached) your (?:weekly |daily |session |5-hour |usage )?limit\b/i;
const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
// eslint-disable-next-line no-control-regex
const line = (value, max) => text(value, max).replace(/[\x00-\x1f\x7f]+/g, " ").trim();

/** One helper as `read` printed it, or null for a line that says nothing of it. */
function helperOf(raw) {
  if (raw === null || typeof raw !== "object") return null;
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).slice(0, 12).filter((step) => ["todo", "doing", "done"].includes(step?.state)).map((step) => ({ text: line(step.text, 80), state: step.state }));
  return {
    assigned: raw.assigned === true,
    started: typeof raw.state === "string",
    waiting: raw.state === "waiting",
    lastProgressAt: Number.isSafeInteger(raw.lastProgressAt) ? raw.lastProgressAt : null,
    checklist: steps,
    pr: PULL.test(raw.pr ?? "") ? raw.pr : null,
    session: UUID.test(raw.session ?? "") ? raw.session : null,
    result: raw.result !== null && typeof raw.result === "object" ? raw.result : null,
  };
}

/** `readCommand`'s answer: `{ ended, helpers: { [group]: ... }, usageByModel }`, or null when it can't be read. */
export function readOf(stdout, groups) {
  let said;
  try { said = JSON.parse(stdout); } catch { return null; }
  if (said === null || typeof said !== "object" || typeof said.helpers !== "object" || said.helpers === null) return null;
  return {
    ended: said.ended === true,
    helpers: Object.fromEntries(groups.map((group) => [group, helperOf(said.helpers[group])])),
    usageByModel: said.usageByModel !== null && typeof said.usageByModel === "object" ? said.usageByModel : {},
  };
}

/** Reasons the box or the pool is at fault, and not the work: the same task may be started again. */
const PASSING = new Set(["spawn", "supervisor", "killed-shutdown", "killed-idle", "signal", "worktree"]);

/**
 * A helper's own result file (`helperPool.mjs` `helperOutcome`) as Tex is told it. `why` is what this object itself asked
 * for ("cancelled" or "limit"), which the box can't say: to the pool both are a stop.
 */
export function outcomeOf(result, why = null) {
  const answer = text(result?.report, 8000);
  const reason = REASON.test(result?.reason ?? "") ? result.reason : "error";
  const failed = {
    answer, reason,
    ...(Number.isSafeInteger(result?.memoryMiB) ? { memoryMiB: result.memoryMiB } : {}),
    ...(result?.running && typeof result.running === "object" ? { running: line(result.running.command, 120) } : {}),
  };
  if (result?.status === "done") return { outcome: "finished", answer };
  if (why === "cancelled") return { ...failed, outcome: "cancelled", reason: "killed-stopped" };
  if (why === "limit") return { ...failed, outcome: "limit", reason: "killed-deadline" };
  if (result?.sessionGone === true) return { ...failed, outcome: "error", error: "sessionGone" };
  if (reason === "cache-stop") return { ...failed, outcome: "error", error: reason, retry: false };
  if (reason === "max-turns") return { ...failed, outcome: "limit" };
  // A helper may already have completed a write. Repeating it cannot repair local cleanup.
  if (reason === "worktree" && result?.detail === "worktree-cleanup") return { ...failed, outcome: "error", error: reason, retry: false };
  if (LIMITED.test(answer) || LIMITED.test(text(result?.stderr, 500))) return { ...failed, outcome: "error", reason: "usage-limit", error: "usage-limit", retry: true };
  return { ...failed, outcome: "error", error: reason, retry: PASSING.has(reason) };
}

/** What a box's helpers have cost so far, each model at its own price; one we have no price for, at the box's. */
export function costSoFar(model, usageByModel, price = null) {
  const total = { usd: 0, tokensIn: 0, tokensOut: 0 };
  for (const [name, usage] of Object.entries(usageByModel).slice(0, 20)) {
    const cost = usageCost(modelOf(name) ? name : model, usage, price);
    total.usd += cost.costUsd;
    total.tokensIn += cost.tokensIn;
    total.tokensOut += cost.tokensOut;
  }
  return total;
}
