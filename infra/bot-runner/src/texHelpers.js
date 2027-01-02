/**
 * The helpers of a bot that runs on Tex, in the bot's own box (SUPA-367,
 * `docs/decisions/app-and-console/bot-box-helpers.md`). Tex hands out the bot's work itself; this only starts a helper,
 * says how it is, hands it a message and stops it.
 *
 * It has an object of its own, `tex:<workspaceId>:<bot>`, of the runner's class and with a container of its own, so the
 * coordinator that runs every other bot is never touched. One box serves all of the bot's helpers: Cloudflare adds a
 * secret by host, for the whole box, so its helpers share one sign-in, one Context grant and one network, as a run's do.
 *
 * - **The verbs only write down what was asked** and wake the object. One alarm does everything in the box, in order:
 *   open it, hand it helpers, read them, renew its credentials, close it `IDLE_MS` after the last one. So a call that is
 *   sent again, or an object that restarts between two steps, starts nothing twice.
 * - **`assign` is once for a job and part.** A later part ends the earlier one first, or is told to come back.
 * - **"ended" is said once every process of that helper is dead** (`texPool.mjs` `reap`), so whoever takes the work over
 *   never works beside it. `cancel` says ok only then.
 * - **The box's grants are ended by name,** each one, and an end that would name none is not sent: that would end every
 *   grant of the bot's, the one Tex is working on included.
 *
 * Kept: `helper:<runId>` while it runs and `done:<runId>` for a week after (never its brief, which is `brief:<runId>`
 * until it ends), `job:<jobId>`, `nextGroup` (a helper's number is never used again), `texBox`, `texEnds`, the ends not yet confirmed, and
 * `texReported` and `texReports`, what the gateway was told the box spent. No credential: the box's grants are the hashes that name them.
 */
import { boxOf } from "./box.js";
import { openCache } from "./boxCache.js";
import { countOf } from "./answerCount.js";
import { egressPlan, githubPropsOf, leaksSecret } from "./egressPlan.js";
import { fallbackAsk, refreshAsk, restAfterRun, stepIn } from "./fallback.js";
import { harnessOf, validateLaunch } from "./harnesses.js";
import { charge, keepAliveMs, ledgerFor, priceIn } from "./ledger.js";
import { openRouterKeyIn, grantsOf, refreshDue, refreshFailed, refreshedInjects, swapInjects } from "./refresh.js";
import { BOT_USER, HOME, PATH, RUN_SECRETS, gitEnvOf, helperWorktreesOn, mcpConfigOf, orchestrationEnv, runEnvOf, trustCommand } from "./scripts.js";
import {
  HELPER_TOOLS, assignCommand, costSoFar, finishCommand, hasPoolCommand, helperCommandOf, messageCommand, outcomeOf,
  poolCommand, readCommand, readOf, reapCommand, stopCommand,
} from "./texHelperScripts.js";
import { bringThreads, saveThreads } from "./threadKeeper.js";
import { openBox } from "./warm.js";
import { objectOf } from "./objectPlace.js";
import { STEP_MS, within } from "./within.js";
import { boxFor, keepWorkspace } from "./workspace.js";

export const TEX_KIND = "tex-helpers";
/** The longest one helper runs, and how long it is given when Tex names no time. */
export const MAX_PART_MS = 2 * 60 * 60_000;
export const TICK_MS = 15_000;
export const IDLE_MS = 5 * 60_000;
/** How long an ended helper is still answered for. */
export const KEEP_MS = 7 * 24 * 60 * 60_000;
/** A box that could not open is tried again after each of these; then the helpers waiting on it are told. */
export const OPEN_RETRY_MS = [15_000, 60_000];
/** A box that has not let a stopped helper go by then is destroyed: that ends the helper for certain. */
export const STUCK_MS = 5 * 60_000;
/** How long a grant can live, and how soon an end that was not confirmed is sent again when nothing else is due. */
const GRANT_MS = 60 * 60_000;
export const END_RETRY_MS = 60_000;
/** How long a report of what the box spent is sent again. The gateway knows its key for two days. */
export const REPORT_MS = 6 * 60 * 60_000;
const REAP_MS = 12_000;
const FINISH_MS = 150_000;
const MAX_MESSAGES = 50;
/** What the box's hook hands over of one message (`helperMessages.mjs` MAX_TEXT); a longer one goes as several. */
const MESSAGE_PART = 1900;
const ROOT = "0:0";
/** The gate's refusals that may pass by themselves; any other is an answer. */
const PASSING_SKIPS = new Set(["no grant", "not bound", "repository unavailable", "workspace busy", "models unread", "no model"]);

const decode = (buffer) => new TextDecoder().decode(buffer);
const refusal = (error) => ({ ok: false, error });
const helperKey = (runId) => "helper:" + runId;
const doneKey = (runId) => "done:" + runId;
const recordOf = async (runner, runId) => (await runner.storage.get(helperKey(runId))) ?? (await runner.storage.get(doneKey(runId))) ?? null;
const jobKey = (jobId) => "job:" + jobId;

const tails = new WeakMap();
/** One change to what is kept at a time. Never around a call to the box: those are bounded in seconds, not in turns. */
function locked(runner, work) {
  const done = (tails.get(runner) ?? Promise.resolve()).then(work);
  tails.set(runner, done.catch(() => {}));
  return done;
}

const wake = (runner) => runner.storage.setAlarm(Date.now());

/** Changes one helper's record; `change` answers the new fields, or null to leave it. Answers the record as it is after. */
function update(runner, runId, change) {
  return locked(runner, async () => {
    const helper = await recordOf(runner, runId);
    if (helper === null) return null;
    const fields = change(helper);
    if (fields === null) return helper;
    const next = { ...helper, ...fields };
    if (next.state !== "ended") await runner.storage.put(helperKey(runId), next);
    else {
      await runner.storage.put(doneKey(runId), next);
      for (const key of [helperKey(runId), "brief:" + runId]) await runner.storage.delete(key);
    }
    return next;
  });
}

const end = (runner, runId, result, fields = {}) =>
  update(runner, runId, (helper) => (helper.state === "ended" ? null : { ...fields, state: "ended", endedAt: Date.now(), result: { ...result, session: fields.session ?? helper.session ?? null } }));

/** The helpers that have not ended, in the order they were asked for. */
async function liveOf(runner) {
  return [...(await runner.storage.list({ prefix: "helper:" })).values()].sort((a, b) => a.group - b.group);
}

// ── The four verbs ──

export async function assignHelper(runner, { workspaceId, bot, owner, botName, jobId, part, title, brief, size, tool, resumeSession, deadline }) {
  const { storage } = runner;
  const before = await storage.get(jobKey(jobId));
  if (before?.runId && part > before.part) {
    const ended = await stopHelper(runner, before.runId, "cancelled");
    if (!ended.ok) return ended;
  }
  return locked(runner, async () => {
    const job = await storage.get(jobKey(jobId));
    if (job?.runId && part === job.part) {
      const helper = await recordOf(runner, job.runId);
      return helper ? { ok: true, runId: job.runId, deadline: helper.deadline, already: true } : refusal("gone");
    }
    if (job?.runId && part < job.part) return refusal("superseded");
    if (part <= (job?.blocked ?? 0)) return refusal("cancelled");
    // Two later parts at once: the first is a run now, and this one ends it on its next try.
    if (job?.runId && (await storage.get(helperKey(job.runId)))) return refusal("busy");
    const box = await storage.get("texBox");
    // With what it may ask for instead: a box runs one tool, and Antigravity's helpers can't be reached in it.
    const tools = box?.run ? [box.run.harness] : HELPER_TOOLS;
    if (tool !== undefined && !tools.includes(tool)) return { ...refusal("tool"), tools };
    const now = Date.now();
    const group = (await storage.get("nextGroup")) ?? 1;
    const runId = "bx_" + crypto.randomUUID().replaceAll("-", "");
    const helper = {
      runId, owner, jobId, part, group, title, ...(size ? { size } : {}), ...(tool ? { tool } : {}), ...(resumeSession ? { resumeSession } : {}),
      state: "starting", assignedAt: now, deadline: Math.min(deadline ?? Infinity, now + MAX_PART_MS), messages: [],
    };
    await storage.put({
      kind: TEX_KIND, who: { workspaceId, bot, owner, botName }, nextGroup: group + 1,
      [helperKey(runId)]: helper, ["brief:" + runId]: brief, [jobKey(jobId)]: { ...job, runId, part, at: now },
    });
    await wake(runner);
    return { ok: true, runId, deadline: helper.deadline };
  });
}

export async function helperStatus(runner, { runId }) {
  const helper = await recordOf(runner, runId);
  if (helper === null) return refusal("gone");
  return {
    ok: true, online: true, answered: true, state: helper.state,
    run: {
      state: helper.state, session: helper.session ?? null, lastProgressAt: helper.lastProgressAt ?? null,
      checklist: helper.checklist ?? [], waiting: helper.waiting === true, pr: helper.pr ?? null,
      ...(helper.state === "ended" ? { result: helper.result } : {}),
    },
  };
}

/** Kept, and handed to the helper once it runs. A message sent again is the same message. */
export async function messageHelper(runner, { runId, messageId, text, from }) {
  let answer = refusal("gone");
  const box = await runner.storage.get("texBox");
  await update(runner, runId, (helper) => {
    if (helper.state === "ended" || helper.stop) return (answer = refusal("ended")), null;
    if (helper.messages.some((each) => each.id === messageId)) return (answer = { ok: true, state: "queued" }), null;
    if ((helper.tool ?? box?.run?.harness ?? "claude-code") !== "claude-code" || helper.messages.length >= MAX_MESSAGES) return (answer = refusal("no_messages")), null;
    answer = { ok: true, state: "queued" };
    return { messages: [...helper.messages, { id: messageId, at: Date.now(), text: from ? `${from}: ${text}` : text }] };
  });
  if (answer.ok) await wake(runner);
  return answer;
}

/** By run, or by job and part: a part whose start was never heard of is kept from starting later. */
export async function cancelHelper(runner, { runId, jobId, part, all }) {
  // Every helper of the bot, when its workspace turns Bots off. Refused until all of them are dead, so it is asked again.
  if (all === true) {
    const answers = [];
    for (const helper of await liveOf(runner)) answers.push(await stopHelper(runner, helper.runId, "cancelled"));
    return answers.find((answer) => answer.ok !== true) ?? { ok: true };
  }
  if (runId !== undefined) return (await recordOf(runner, runId)) !== null ? stopHelper(runner, runId, "cancelled") : refusal("gone");
  const mine = await locked(runner, async () => {
    const job = await runner.storage.get(jobKey(jobId));
    await runner.storage.put(jobKey(jobId), { ...job, blocked: Math.max(job?.blocked ?? 0, part), at: Date.now() });
    return job?.runId && job.part === part ? job.runId : null;
  });
  return mine === null ? { ok: true } : stopHelper(runner, mine, "cancelled");
}

/**
 * Stops one helper, whichever step it is at, and answers ok only once nothing of it runs. The stop is kept first, so a
 * box that doesn't answer now is asked again by the alarm, and a helper the box doesn't have yet never reaches it.
 */
async function stopHelper(runner, runId, why) {
  const helper = await update(runner, runId, (each) => (each.state === "ended" || each.stop ? null : { stop: why, stopAt: Date.now() }));
  if (helper === null || helper.state === "ended") return { ok: true };
  if (!helper.handed || !boxOf(runner.ctx).running) {
    await end(runner, runId, outcomeOf(null, helper.stop));
    return { ok: true };
  }
  await settle(runner, helper).catch(() => null);
  if ((await recordOf(runner, runId))?.state === "ended") return { ok: true };
  await wake(runner);
  return refusal("busy");
}

// ── The box ──

async function exec(runner, command, { user = BOT_USER, ms = STEP_MS, stdin, env = {} } = {}) {
  const out = await within(boxOf(runner.ctx).exec(command, { user, env: { PATH, HOME, COORDINATOR_HOME: `${HOME}/.coordinator`, ...env }, stderr: "ignore", ...(stdin === undefined ? {} : { stdin: new Blob([stdin]).stream() }) }).then((p) => p.output()), ms, "box");
  return { code: out.exitCode ?? 0, stdout: decode(out.stdout) };
}

async function readBox(runner, groups) {
  const { code, stdout } = await exec(runner, readCommand(groups));
  return code === 0 ? readOf(stdout, groups) : null;
}

/** Ends a helper that has its result or was asked to stop, once the box says no process of it is left. */
async function settle(runner, helper) {
  if (helper.stop) await exec(runner, stopCommand(helper.group));
  // As root: the box's own programs may have started something as another user.
  if ((await exec(runner, reapCommand(helper.group, REAP_MS), { user: ROOT, ms: REAP_MS + 5_000 })).code !== 0) return;
  const said = (await readBox(runner, [helper.group]))?.helpers[helper.group] ?? null;
  const result = outcomeOf(said?.result, helper.stop);
  await end(runner, helper.runId, result, seenOf(said));
  if (result.reason === "usage-limit") await runner.storage.put("texBox", { ...(await runner.storage.get("texBox")), limited: true });
}

const seenOf = (said) => (said === null ? {} : {
  ...(said.session ? { session: said.session } : {}), ...(said.pr ? { pr: said.pr } : {}),
  lastProgressAt: said.lastProgressAt, checklist: said.checklist, waiting: said.waiting,
});

/** What this box has cost, told to the bot's own object, which keeps its one ledger: its daily limit and Raise are the same. */
async function spend(runner, who, totals = {}) {
  return within(objectOf(runner.env, `${who.workspaceId}:${who.bot}`).helperSpend(totals), STEP_MS, "ledger");
}

/** `spend`'s other side. `usd` and the tokens are a box's totals, so being told twice adds nothing. */
export async function helperSpend(runner, { box, usd = 0, tokensIn = 0, tokensOut = 0, pausedMailed }) {
  let ledger = ledgerFor(await runner.read("ledger"));
  if (box !== undefined) {
    const last = await runner.read("texSpend");
    const from = last?.box === box ? last : { usd: 0, tokensIn: 0, tokensOut: 0 };
    const more = { costUsd: usd - from.usd, tokensIn: tokensIn - from.tokensIn, tokensOut: tokensOut - from.tokensOut };
    // A box is one run on the panel, counted when it first reports.
    ledger = { ...charge(ledger, more), runs: ledger.runs + (last?.box === box ? 0 : 1) };
    await runner.storage.put("texSpend", { box, usd, tokensIn, tokensOut });
  }
  if (pausedMailed === true) ledger.pausedMailed = true;
  await runner.storage.put("ledger", ledger);
  return { spentUsd: ledger.spentUsd, raisedUsd: ledger.raisedUsd, pausedMailed: ledger.pausedMailed };
}

/**
 * Tells the gateway what the box spent since the last report, for the bot's one count with its runs on Tex. A report is
 * kept until it is confirmed and sent again under its own key, which counts once; the next one waits for it, so
 * only one is ever sent again however long the gateway is away. `last`: the box is closing, so what is left is kept now.
 */
async function report(runner, who, box, usd, last = false) {
  const { storage } = runner;
  const told = await storage.get("texReported");
  const from = told?.box === box.id ? told : { box: box.id, usd: 0, n: 0 };
  const waiting = (await storage.get("texReports")) ?? [];
  if (usd <= from.usd || (waiting.length && !last)) return;
  const n = from.n + 1;
  await storage.put({
    texReported: { box: box.id, usd, n },
    texReports: [...waiting, { key: `${box.id}:${n}`, usd: usd - from.usd, owner: box.owner ?? who.owner, at: Date.now() }],
  });
}

async function sendReports(runner, who, log) {
  const { storage } = runner;
  const left = [];
  for (const each of (await storage.get("texReports")) ?? []) {
    const { key, usd, owner, at } = each;
    const answer = await runner.gateway("/runner/spend", { workspaceId: who.workspaceId, bot: who.bot, owner, usd, key });
    if (answer?.ok === true) continue;
    if (Date.now() - at < REPORT_MS) left.push(each);
    else log({ event: "tex_spend_lost" });
  }
  if (left.length) await storage.put("texReports", left);
  else await storage.delete("texReports");
}

const askStart = async (runner, who, ledger, extra) => runner.gateway("/runner/start", { ...who, ...ledger, inject: true, openRouter: true, codex: true, helper: true, ...extra });

/** Ends the box's grants, by name. With none to name nothing is sent: that end would be every grant of the bot's. */
async function endGrants(runner, who, box, log) {
  const grants = grantsOf(box?.run ?? box);
  if (!grants.length) return log({ event: "tex_box_no_grant" });
  const rested = box.limited && box.run?.environmentAccount ? { environmentAccount: box.run.environmentAccount, harness: box.run.harness, rateLimited: true } : {};
  await sendEnd(runner, { ...who, owner: box.owner ?? who.owner }, { grants, at: Date.now() }, rested);
}

/** An end nobody confirmed is kept and sent again, until the grants it names have run out by themselves. */
async function sendEnd(runner, who, { grants, at }, rested = {}) {
  const answer = await runner.gateway("/runner/end", { workspaceId: who.workspaceId, bot: who.bot, owner: who.owner, grants, ...rested });
  if (answer?.ok === true && answer.failed !== true) return;
  await runner.storage.put("texEnds", [...((await runner.storage.get("texEnds")) ?? []), { grants, at, owner: who.owner }]);
}

async function sendEndsAgain(runner, who) {
  const ends = (await runner.storage.get("texEnds")) ?? [];
  await runner.storage.delete("texEnds");
  for (const each of ends) if (Date.now() - each.at < GRANT_MS) await sendEnd(runner, { ...who, owner: each.owner }, each);
}

async function destroy(runner) {
  if (boxOf(runner.ctx).running) await within(boxOf(runner.ctx).destroy(), STEP_MS, "destroy").catch(() => null);
}

/** Opens a box for the bot's helpers: `{ box }`, or `{ why, again }` when it couldn't. */
async function open(runner, who, log) {
  const { storage, ctx, env: worker } = runner;
  const answer = await askStart(runner, who, await spend(runner, who), await fallbackAsk(storage));
  if (answer?.paused === true) {
    if (answer.mailed !== false) await spend(runner, who, { pausedMailed: true });
    return { why: "daily-limit", again: false };
  }
  const run = answer?.run;
  if (!run || typeof run !== "object") return { why: String(answer?.skip ?? "no answer").slice(0, 40).replaceAll(" ", "-"), again: answer === null || PASSING_SKIPS.has(answer.skip) };
  // Kept before anything else, so its grant is ended by name even when this object stops here.
  const boxId = crypto.randomUUID();
  await storage.put("texBox", { id: boxId, owner: who.owner, state: "opening", grants: grantsOf({ grants: undefined, grant: run.grant }) });
  const adapter = HELPER_TOOLS.includes(run.harness) ? harnessOf(run.harness) : null;
  if (adapter === null || typeof run.grant !== "string" || !run.env || typeof run.env !== "object") return { why: "tool", again: false };
  run.coordinator = true;
  run.countId = crypto.randomUUID();
  const count = countOf(who, run, "helper");
  await openCache(storage, count);
  const plan = egressPlan(run, count);
  const env = runEnvOf(run, {
    ...gitEnvOf(run.gitIdentity), PATH, HOME, MODEL: run.model, MCP_CONFIG: mcpConfigOf(run.mcpUrl),
    ...orchestrationEnv(adapter, who, run, true, null, true, helperWorktreesOn(worker.HELPER_WORKTREES)),
    PROMPT: "", UNIFIED_INBOX: "0", HELPER_COMMAND: helperCommandOf(run.harness),
  }, worker);
  // Tex passes on what one helper needs to tell another.
  env.THREAD_MESSAGES = "0";
  env.THREAD_WAITS = "0"; // Tex has no loop that would end a wait
  const secrets = plan.intercepts.filter((each) => each.kind === "inject").map((each) => each.props);
  if (leaksSecret(env, secrets)) return { why: "secret-in-env", again: false };
  validateLaunch(adapter, { run, unified: true, env, secrets, log });
  const container = boxOf(ctx);
  const github = githubPropsOf(worker, ctx.id?.toString() ?? "", boxId);
  const opened = await openBox(container, storage, plan, boxFor(Number(env.INBOX_HELPER_LIMIT), undefined, env.HELPER_CLASSES), Date.now(), github);
  await container.setInactivityTimeout(keepAliveMs("run"));
  await exec(runner, trustCommand(), { user: ROOT }).catch(() => null);
  if ((await exec(runner, hasPoolCommand())).code !== 0) {
    // From an image of before the pool: neither this box nor the copy it came from is used again.
    for (const key of ["workspace", "boxImage"]) await storage.delete(key);
    return { why: "old-box", again: true };
  }
  await bringThreads(runner, log);
  const launched = await within(container.exec(poolCommand(run.harness), { user: BOT_USER, cwd: `${HOME}/work`, stdout: "ignore", stderr: "ignore", env: { ...env, SECRET_NAMES: RUN_SECRETS.join(" ") } }).then((p) => p.exitCode), STEP_MS, "launch");
  if (launched) return { why: "launch", again: true };
  const now = Date.now();
  const box = {
    ...(await storage.get("texBox")), state: "open", openedAt: now, idleAt: now,
    run: {
      coordinator: true, countId: run.countId, ...(count?.agentCacheFloor ? { agentCacheFloor: count.agentCacheFloor } : {}), startedAt: now, secretsAt: now, model: run.model, price: priceIn(run), harness: run.harness, grants: grantsOf(run),
      backup: run.backup === true, fallback: run.fallback === true, step: stepIn(run), more: run.more === true,
      environmentAccount: typeof run.environmentAccount === "string" ? run.environmentAccount : null, environmentHealthyPeers: run.environmentHealthyPeers === true,
      injectHosts: [...new Set(plan.intercepts.filter((each) => each.kind === "inject").map((each) => each.host))], openRouterKey: openRouterKeyIn(plan),
    },
  };
  await storage.put("texBox", box);
  log({ event: "tex_box_open", harness: run.harness, restored: opened.restored === true, network: plan.network });
  return { box };
}

/** Closes the box: its conversations and workspace kept as a run's are, its grants ended, then the container. */
async function close(runner, who, box, log) {
  if (boxOf(runner.ctx).running && box.run) {
    const done = await exec(runner, finishCommand(), { ms: FINISH_MS }).then((out) => out.code === 0, () => false);
    await charged(runner, who, box, await readBox(runner, []).catch(() => null), true).catch(() => null);
    await sendReports(runner, who, log);
    await saveThreads(runner, box.run, log, { all: true });
    if (done) log({ event: "workspace_keep", ...(await keepWorkspace(boxOf(runner.ctx), runner.storage, { startedAt: box.run.startedAt, harness: box.run.harness })) });
    if (box.limited) await restAfterRun(runner.storage, box.run, { exit: 1, result: { limited: true, is_error: true } });
  }
  await endGrants(runner, who, box, log);
  await destroy(runner);
  await runner.storage.delete("texBox");
  log({ event: "tex_box_closed", limited: box.limited === true });
}

async function charged(runner, who, box, said, last = false) {
  if (said === null || !Object.keys(said.usageByModel).length) return;
  const total = costSoFar(box.run.model, said.usageByModel, priceIn(box.run));
  await report(runner, who, box, total.usd, last);
  await spend(runner, who, { box: box.id, ...total });
}

/** Fresh credentials for the box, asked for as `runner.js` `refreshCredentials` does; every grant it gets is kept to be ended. */
async function renew(runner, who, log) {
  const mark = async (fields) => {
    const box = await runner.storage.get("texBox");
    await runner.storage.put("texBox", { ...box, run: { ...box.run, ...fields } });
    return { ...box.run, ...fields };
  };
  const box = await runner.storage.get("texBox");
  const run = box.run;
  const tries = (Number(run.refreshTries) || 0) + 1;
  await mark({ secretsAt: Date.now(), refreshTries: tries });
  const answer = await askStart(runner, who, { ...(await spend(runner, who)), pausedMailed: true }, refreshAsk(run));
  if (typeof answer?.run?.grant === "string") await mark({ grants: grantsOf(run, answer) });
  const github = githubPropsOf(runner.env, runner.ctx.id?.toString() ?? "", box.id);
  const swap = swapInjects(boxOf(runner.ctx), refreshedInjects(run, answer, countOf(who, run, "helper"), github));
  const failed = refreshFailed(answer, swap);
  if (!failed) await mark({ refreshTries: 0 });
  log({ event: "credentials_refresh", ...swap, skip: typeof answer?.skip === "string" ? answer.skip.slice(0, 40) : null, ...(failed ? { tries } : {}) });
}

// ── The alarm ──

/** Hands the box one helper. Kept as handed first, so a stop from here on is made in the box. */
async function hand(runner, helper) {
  const now = await update(runner, helper.runId, (each) => (each.state === "ended" || each.stop ? null : { handed: true }));
  if (!now || now.state === "ended" || now.stop) return;
  const brief = await runner.storage.get("brief:" + helper.runId);
  if (typeof brief !== "string") return;
  await exec(runner, assignCommand(helper.group), { stdin: JSON.stringify({ name: helper.title, brief, ...(helper.size ? { size: helper.size } : {}), ...(helper.resumeSession ? { session: helper.resumeSession } : {}), ...(Number.isSafeInteger(helper.deadline) ? { deadline: helper.deadline } : {}) }) });
}

async function sendMessages(runner, helper) {
  for (const message of helper.messages.filter((each) => each.text !== undefined)) {
    for (let at = 0, n = 0; at < message.text.length; at += MESSAGE_PART, n += 1) {
      await exec(runner, messageCommand(helper.group, `${message.at}-${String(n).padStart(2, "0")}-${message.id}`), { env: { MESSAGE: JSON.stringify({ text: message.text.slice(at, at + MESSAGE_PART) }) } });
    }
    // Its words go once the box has them; its id stays, so it is never handed over again.
    await update(runner, helper.runId, (each) => ({ messages: each.messages.map(({ id, at, text }) => (id === message.id ? { id, at } : { id, at, text })) }));
  }
}

async function pass(runner, who, log) {
  const { storage, ctx } = runner;
  await sendEndsAgain(runner, who);
  await sendReports(runner, who, log);
  let box = (await storage.get("texBox")) ?? null;
  let helpers = await liveOf(runner);
  const lost = async (which) => {
    for (const helper of helpers.filter(which)) await end(runner, helper.runId, helper.stop ? outcomeOf(null, helper.stop) : { outcome: "lost", answer: "", error: "lost", reason: "lost", retry: true });
  };
  // Handed to another person: nothing one of them asked for runs on the other's grant and sign-in.
  await lost((each) => !each.handed && each.owner !== who.owner);
  // That, or the box died, or this object stopped while opening one: what was in it is lost, and Tex decides whether to go on.
  if (box !== null && (box.state !== "open" || !boxOf(ctx).running || box.owner !== who.owner)) {
    await lost((each) => each.handed);
    if (box.run) await saveThreads(runner, box.run, log, { all: true });
    await endGrants(runner, who, box, log);
    await destroy(runner);
    await storage.delete("texBox");
    box = null;
  }
  for (const helper of helpers) if (helper.state !== "ended" && !helper.stop && helper.deadline <= Date.now()) await stopHelper(runner, helper.runId, "limit");
  helpers = await liveOf(runner);
  if (box !== null && helpers.some((each) => each.stop && Date.now() - each.stopAt >= STUCK_MS)) {
    log({ event: "tex_box_stuck" });
    await destroy(runner);
    return 1_000;
  }
  if (box === null) {
    if (!helpers.length) return null;
    const tries = (await storage.get("texTries")) ?? 0;
    let opened;
    try { opened = await open(runner, who, log); } catch { opened = { why: "box", again: true }; }
    if (!opened.box) {
      log({ event: "tex_box_failed", why: opened.why, tries });
      const left = await storage.get("texBox");
      if (left) await endGrants(runner, who, left, log);
      await destroy(runner);
      await storage.delete("texBox");
      if (opened.again && tries < OPEN_RETRY_MS.length) {
        await storage.put("texTries", tries + 1);
        return OPEN_RETRY_MS[tries];
      }
      await storage.delete("texTries");
      for (const helper of helpers) await end(runner, helper.runId, { outcome: "error", answer: "", error: opened.why, reason: opened.why, retry: opened.again });
      return null;
    }
    await storage.delete("texTries");
    box = opened.box;
  }

  const groups = helpers.filter((each) => each.handed).map((each) => each.group);
  const said = await readBox(runner, groups);
  for (const helper of helpers) {
    const seen = said?.helpers[helper.group] ?? null;
    if (helper.stop || seen?.result) await settle(runner, helper);
    else if (said?.ended) await end(runner, helper.runId, { outcome: "lost", answer: "", error: "lost", reason: "supervisor", retry: true }, seenOf(seen));
    else if (seen !== null) await update(runner, helper.runId, (each) => (each.state === "ended" ? null : { ...seenOf(seen), ...(seen.started ? { state: "running" } : {}) }));
    // A box at its sign-in's limit takes no more: they wait for the next one.
    if (helper.tool && helper.tool !== box.run.harness && !helper.handed) await end(runner, helper.runId, { outcome: "error", answer: "", error: "tool", reason: "tool", retry: false });
    else if ((await storage.get("texBox")).limited !== true && !said?.ended && !helper.stop && !seen?.assigned) await hand(runner, helper);
  }
  if (said !== null) await charged(runner, who, box, said);
  helpers = await liveOf(runner);
  for (const helper of helpers) if (helper.handed && !helper.stop && helper.messages.length && box.run.harness === "claude-code") await sendMessages(runner, helper);
  box = await storage.get("texBox");
  const inside = helpers.filter((each) => each.handed);
  if (said?.ended || (box.limited && !inside.length)) {
    await close(runner, who, box, log);
    return (await liveOf(runner)).length ? 0 : null;
  }
  if (helpers.length) await storage.put("texBox", { ...box, idleAt: Date.now() });
  else if (Date.now() - box.idleAt >= IDLE_MS) {
    await close(runner, who, box, log);
    return (await liveOf(runner)).length ? 0 : null;
  }
  if (refreshDue(box.run)) await renew(runner, who, log);
  await saveThreads(runner, box.run, log);
  return TICK_MS;
}

/** One pass over the bot's box and helpers; sets when the next one is due. A pass that throws is tried again. */
export async function tickHelpers(runner, log) {
  const who = await runner.storage.get("who");
  let next = TICK_MS;
  try {
    next = await pass(runner, who, log);
  } catch (error) {
    log({ event: "tex_box_pass_failed", name: String(error?.name ?? "Error").slice(0, 40) });
  }
  await locked(runner, async () => {
    const waiting = (await liveOf(runner)).some((each) => !each.handed);
    const box = await runner.storage.get("texBox");
    // One asked for while this pass ran set an alarm this one would push back.
    if (next === null && (waiting || box)) next = 0;
    if (next === null && ((await runner.storage.get("texEnds")) || (await runner.storage.get("texReports")))) next = END_RETRY_MS;
    if (next !== null) await runner.storage.setAlarm(Date.now() + (waiting && box?.state === "open" && !box.limited ? Math.min(next, 1_000) : next));
  });
  if (next === null) await prune(runner);
}

/** Forgets what ended a week ago, once there is nothing left to do. */
async function prune(runner) {
  const old = Date.now() - KEEP_MS;
  for (const [key, helper] of await runner.storage.list({ prefix: "done:" })) if (helper.endedAt < old) await runner.storage.delete(key);
  for (const [key, job] of await runner.storage.list({ prefix: "job:" })) if (job.at < old) await runner.storage.delete(key);
}
