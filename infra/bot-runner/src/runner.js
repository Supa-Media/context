/**
 * One bot's runner: a Durable Object per bot (`<workspaceId>:<bot>`), with a container started for each run and
 * destroyed when it ends (`projects/bot-runner`, SUPA-208).
 *
 * When a run ends, what it said and which tools it called are saved as a note beside the bot's card (`transcript.js`),
 * and its workspace is kept as a container snapshot the next run starts from (`workspace.js`).
 *
 * Mail for the bot arrives as items (kind and note path, no text). They wait for the card’s batch window so a burst becomes one
 * run; a person's line starts it now. A run asks the gateway to start (`GATEWAY /runner/start`): the gateway mints a
 * short-lived grant bound to this bot, checks the card, the flag and today's limit, and hands back the run's secrets
 * (the model credential, the grant, its environment's network secrets) for this run only. Each becomes one of
 * Cloudflare's outbound intercepts (`egressPlan.js`), which adds it to the container's requests to its host: the
 * container holds placeholders, and nothing secret is stored here. The card's environment decides what else the
 * container may reach, and which repositories, setup script and variables the run gets (`scripts.js` `runEnvOf`).
 *
 * The same class serves a Claude sign-in (`login:<workspaceId>:<bot>`): `claude setup-token` in a container of its
 * own, its address returned to the app, the code the person pastes written back in, and the token it prints handed to
 * the gateway, which seals it in the person's vault. That container is destroyed as soon as the sign-in ends.
 */

import { claimTrial, finishTrial, recordTrial, revokeTrial, trialSnapshot } from "./checkoutTrial.js";
import { observe, sampleFor } from "./progress.js";
import { HEARTBEAT_MS, heartbeatOf, liveOf, parseProbe } from "./live.js";
import { DurableObject } from "cloudflare:workers";
import {
  BATCH_MS, batchMsOf, POLL_MS, RUN_SECONDS, keepAliveMs, LIMITED_RETRY_MS, PAUSED_RECHECK_MS,
  charge, coversSignal, urgentAsk, enqueue, errorOf, deliveryRoute, ledgerFor, nextAlarm, priceIn, raise, runCost, statusOf,
} from "./ledger.js";
import { agyAction } from "./agy-box.js";
import { finishClaudeLogin, startClaudeLogin } from "./claudeLogin.js";
import { startDeviceLogin, checkDeviceLogin } from "./codexLogin.js";
import { boxOf } from "./box.js";
import { cacheStep, openCache } from "./boxCache.js";
import { countOf } from "./answerCount.js";
import { egressPlan, githubPropsOf, leaksSecret, registerEgress } from "./egressPlan.js";
import {
  BOT_USER, CLONE_SECONDS, SETUP_SECONDS, HOME, gitEnvOf, PATH, RUN_SECRETS, orchestrationEnv, inboxCommand,
  itemsOf, leftoverCommand, loginScreenCommand, mcpConfigOf, parseExit, parseResult, pollCommand,
  prepareCommand, prepareErrorOf, resultCommand, runCommand, runEnvOf, trustCommand, helperWorktreesOn,
} from "./scripts.js";
import { eventsOf, readerErrorOf, readerOf, transcriptCommand } from "./transcript.js";
import { ALERT_TRIES, SIGN_IN_SKIPS, SKIPS, NEUTRAL_SKIPS, alarmFix, alertDue, healthOf, retryMs } from "./health.js";
import { runDiagnostics } from "../../../packages/shared/src/botRunErrors.cjs";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { createGithubState, githubFetch, invalidateGithubAnswers } from "./githubCalls.js";
import { boxFor, dropWorkspace, freshOptions, keepWorkspace } from "./workspace.js";
import { aliveMsOf, openBox, park, shapeOf, warmMinutesOf } from "./warm.js";
import { STEP_MS, within, whyFailed } from "./within.js";
import { openRouterKeyIn, gaveUp, grantsOf, refreshDue, refreshFailed, refreshedInjects, swapInjects } from "./refresh.js";
import { lifecycle, reportExecution } from "./lifecycle.js";
import { capabilities, harnessOf, retryMessage, validateLaunch } from "./harnesses.js";
import { fallbackAsk, hitLimit, movesOn, refreshAsk, rest, restAfterRun, stepIn } from "./fallback.js";
import { planIn } from "./wakePrompt.js";
import { accountOf, keepUsage, labelIn, measured, recentDays, runUsage, tallyWith, USAGE_READ_MS, wokenBy } from "./usage.js";
import { countsTowardPark, cutShort, nextContinuations, restsQuietly, stoppedWorking } from "./continuation.js";
import { FOLLOW_UP, fastPath, missedRun, reliableAsksOn, settleOwed } from "./reliableAsks.js";
import { SHORT_RUN_MS, fromPerson, personFirstOn } from "./personFirst.mjs";
import { logReplyEnds } from "./replyEndLog.js";
import { humanInboxCommand, humanReplyCommandOf, humanReplySlotOn } from "./humanReplyPlan.mjs";
import { COORDINATOR_REST_MS, coordinatorOn, coordinatorSwitch, hasLoop, neverReached } from "./coordinatorPlan.mjs";
import { sendState } from "./botState.js";
import { boxWork, stoppedWork, workOf } from "./workSignal.js";
import { bringThreads, saveThreads } from "./threadKeeper.js";
import { TEX_KIND, assignHelper, cancelHelper, helperSpend, helperStatus, messageHelper, tickHelpers } from "./texHelpers.js";
import { PULLS_MS, lastSignals, sendSignals, signalsOn, splitSignals } from "./signals.js";

const GRACE_MS = 2 * 60 * 1000;
/** The root user, for the one command that trusts the intercepts' CA. */
const ROOT = "0:0";

const RUNNING = new Set(["running", "finishing"]);

const decode = (buffer) => new TextDecoder().decode(buffer);

export class BotRunner extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // A restarted object starts with no inactivity timeout, so a running container would stop as soon as it went idle.
    const container = boxOf(ctx);
    if (container.running) {
      void ctx.blockConcurrencyWhile(async () => container.setInactivityTimeout(aliveMsOf(await ctx.storage.get("warm"), keepAliveMs(await ctx.storage.get("kind")))));
    }
  }

  get storage() {
    return this.ctx.storage;
  }

  /** The stateless outbound entrypoint calls back here so GitHub answers stay in this bot's runner object. */
  githubCall(request, props) {
    const url = new URL(request.url);
    if (url.protocol !== "https:" || url.hostname.toLowerCase().replace(/\.$/, "") !== "api.github.com") return new Response("Refused.", { status: 403 });
    const preview = this.env.QA_DRIVER === "1" || props.preview === true;
    const standin = props.standin ?? this.env.GITHUB_STANDIN ?? null;
    if (preview && !standin) return new Response("GitHub stand-in is not bound in this preview.", { status: 403 });
    this.githubState ??= createGithubState();
    return githubFetch(request, { ...props, state: this.githubState, preview, standin });
  }

  invalidateGithub() {
    this.githubState ??= createGithubState();
    invalidateGithubAnswers(this.githubState);
    return true;
  }

  async read(key, fallback = null) {
    return (await this.storage.get(key)) ?? fallback;
  }

  /** A read only the usage counts want: bounded, and `undefined` when it fails, so it never holds a run open. */
  async counted(key) {
    return within(this.read(key), USAGE_READ_MS, key).catch(() => undefined);
  }

  // ── Runs ──

  // Serialize only the inbox handoff and state changes. The gateway, setup, helpers and snapshots can take
  // minutes. Deliveries during those waits must still be accepted and survive an object restart.
  #tail = Promise.resolve();
  #phase = null; // Suppress repeated progress logs across polls. Never used for control flow.
  #lastHeartbeatAt = 0; // Rate-limit periodic mid-run heartbeat logs across polls.
  #pullsAt = 0; // Rate-limit reading the threads' pull requests across polls.

  #handoff(work) {
    const done = this.#tail.then(work);
    this.#tail = done.catch(() => {});
    return done;
  }

  async deliver({ workspaceId, bot, owner, botName, item, urgent, soon, batchMinutes }) {
    return this.#handoff(async () => {
      const batchMs = batchMsOf(batchMinutes);
      // An ask or an awaited answer for a coordinator (SUPA-325) starts its run now, ranked as any mail; a bot whose
      // runs are failing keeps its retry time.
      const prompt = soon === true && coordinatorSwitch(this.env.COORDINATOR) && !(await this.read("failStreak", 0));
      const signal = urgent && item.unified ? { ...item, urgency: "urgent" } : prompt ? { ...item, soon: "1" } : item;
      const state = await this.read("state", "idle");
      // A timed wake for work it already has (`workspaceStore/workWake.js`) is only for a bot doing nothing.
      if (signal.type === "work" && (state !== "idle" || (await this.read("queue", [])).length > 0)) return { ok: true };
      if (signal.unified && signal.version && coversSignal(await this.read("receipts", []), signal)) {
        await this.heal();
        return { ok: true };
      }
      const was = await this.read("queue", []);
      const queue = enqueue(was, signal);
      const now = Date.now();
      // Persist before calling the container. The next poll can recover a failed handoff.
      await this.storage.put({
        who: { workspaceId, bot, owner, botName }, batchMs, queue,
        ...(was.length === 0 ? { queuedAt: now } : {}),
        ...(state === "idle" ? { state: "waiting", retrying: false } : {}),
      });
      const current = await this.storage.getAlarm();
      // An idle bot's alarm only renews what it said of itself (`botState.js`): mail never waits for that one.
      const next = nextAlarm({ now, urgent: urgent === true || prompt, human: signal.human === "1", current: state === "idle" ? null : current, state: state === "idle" ? "waiting" : state, batchMs });
      if (next !== null && next !== current) await this.storage.setAlarm(next);
      await this.heal();
      this.ctx.waitUntil(this.checkHealth().catch(() => null));
      if (deliveryRoute({ state, containerRunning: boxOf(this.ctx).running }) === "inbox") {
        const run = await this.read("run");
        if (run && await this.#forward(run, queue)) return { ok: true, live: true };
      }
      return { ok: true };
    });
  }

  #reports = Promise.resolve();

  /** What the box last said it holds (`workSignal.js`); null until this object has heard from the run's box. */
  #box = null;

  /** Tells the workspace how the bot is and what it is on, when that changed (`botState.js`): one at a time, so an older word never lands last. */
  report() {
    this.#reports = this.#reports.then(async () => sendState(this, { work: await this.workNow(), model: this.#box?.model })).catch(() => log({ event: "state_failed" }));
    return this.#reports;
  }

  /** The threads it is on now; undefined, so what was said stands, where this object woke mid-run and has not polled yet. */
  async workNow() {
    const run = RUNNING.has(await this.read("state", "idle")) ? await this.read("run") : null;
    if (run && this.#box === null) return undefined;
    return workOf({ run, box: this.#box ?? undefined, stopped: await this.read("stoppedWork", []) });
  }

  /** Its person signed it in again, so what the last start said of its sign-in no longer holds. */
  async signedIn() {
    if (SIGN_IN_SKIPS[await this.read("lastSkip")] !== undefined) await this.storage.put({ lastSkip: null, failStreak: 0, lastError: null });
    this.ctx.waitUntil(this.report());
    return { ok: true };
  }

  // Signal a settings change even if a box is still starting. New mail belongs
  // to the next launch. Existing asks can finish in the original box.
  nextRun() {
    return this.#handoff(async () => {
      await this.storage.put("generation", crypto.randomUUID());
      await this.signedIn();
      if (await this.read("state") === "waiting") await this.storage.setAlarm(Date.now());
      return { ok: true };
    });
  }

  async #forward(run, queue) {
    if ((run.generation ?? null) !== await this.read("generation")) return false;
    // A fast run (SUPA-309) takes nothing live: what arrives waits for the next run, a person's line included.
    if (run.scope) return false;
    let asks = run.asks ?? [];
    const pending = [];
    const slotted = [];
    // Past its short-run cutoff a run takes only a person's message; the rest starts the next run (`personFirst.mjs`).
    // A coordinator (`coordinatorPlan.mjs`) is always free: it takes everything, in its one inbox.
    const short = !run.coordinator && personFirstOn(this.env.PERSON_FIRST) && Date.now() > (Number(run.startedAt) || Infinity) + SHORT_RUN_MS;
    const useHumanSlot = !run.coordinator && humanReplySlotOn(this.env.HUMAN_REPLY_SLOT) && Boolean(humanReplyCommandOf(run.harness));
    for (const item of queue) {
      if (item.version && coversSignal(asks, item)) continue;
      if (short && !fromPerson(item)) {
        pending.push(item);
        continue;
      }
      if (useHumanSlot && fromPerson(item)) {
        try {
          const slot = await boxOf(this.ctx).exec(humanInboxCommand(), { user: BOT_USER, env: { PATH, HOME, ITEM: JSON.stringify(item) }, stdout: "ignore", stderr: "ignore" });
          if ((await slot.exitCode) === 0) {
            asks = enqueue(asks, item);
            slotted.push(item);
            log({ event: "human_reply_slot", routed: "slot" });
            continue;
          }
        } catch {
          // Fall back to the main inbox below so a human message is never lost.
        }
        log({ event: "human_reply_slot", routed: "inbox_fallback" });
      }
      try {
        const process = await boxOf(this.ctx).exec(inboxCommand(), { user: BOT_USER, env: { PATH, HOME, ITEM: JSON.stringify(item) }, stdout: "ignore", stderr: "ignore" });
        if ((await process.exitCode) === 0) {
          asks = enqueue(asks, item);
          continue;
        }
      } catch {
        // The durable queue retains the item until the next run.
      }
      pending.push(item);
    }
    await this.storage.put({ run: { ...run, asks }, queue: pending, ...(pending.length === 0 ? { queuedAt: null } : {}) });
    if (slotted.length > 0) {
      this.#box = { ...this.#box, claims: this.#box?.claims ?? [], quick: [...slotted, ...(this.#box?.quick ?? [])] };
    }
    // Said at once, not at the next poll: the slot has the message, or the coordinator does.
    if (slotted.length > 0 || (run.coordinator && asks !== run.asks)) this.ctx.waitUntil(this.report());
    return pending.length === 0;
  }

  /** Tells a coordinator run what changed in its threads (`signals.js`); a failure is only logged, and the next poll tries again. */
  async signal(run) {
    if (!run.coordinator || !signalsOn(this.env.COORDINATOR_SIGNALS)) return;
    const checkPulls = Date.now() - this.#pullsAt >= PULLS_MS;
    if (checkPulls) this.#pullsAt = Date.now();
    try {
      const sent = await sendSignals(this, run, { checkPulls });
      if (sent.length) log({ event: "signals", sent: sent.length, kinds: [...new Set(sent.map((item) => item.signal))] });
    } catch (error) {
      log({ event: "signals_failed", why: whyFailed(error) });
    }
  }

  saveSignals(run, signals) {
    return this.#handoff(async () => {
      const live = await this.read("run");
      if (live?.startedAt === run.startedAt) await this.storage.put("run", { ...live, signals });
    });
  }

  async status() {
    await this.heal();
    const health = await this.healthNow();
    // The mail, when one is due, goes after the answer: the panel never waits on it.
    this.ctx.waitUntil(this.checkHealth().catch(() => null));
    const live = await this.read("run");
    const summary = statusOf({
      ledger: await this.read("ledger"),
      state: await this.read("state", "idle"),
      lastRunAt: await this.read("lastRunAt"),
      lastError: await this.read("lastError"),
      health,
      workspace: await this.read("workspace"),
    });
    const helpers = await sampleFor(this.storage, summary.lastRunAt);
    if (helpers) summary.helpers = helpers;
    const usageDays = recentDays(await this.counted("usageDays"), botRunner.spendDay(Date.now()));
    if (Object.keys(usageDays).length > 0) summary.usageDays = usageDays;
    return summary.state === "running" && live ? { ...summary, active: { harness: live.harness, model: live.model } } : summary;
  }

  /** Bounded mid-run inspection of the active container (`live.js`). */
  async live() {
    const snapshot = await liveOf(this);
    const trial = await trialSnapshot(this.storage).catch(() => null);
    return trial ? { ...snapshot, checkoutTrial: trial } : snapshot;
  }

  /** The watchdog: a queue, a run or a pause is never left without an alarm, nor with one long past (`health.js`). */
  async heal() {
    const at = alarmFix({ state: await this.read("state", "idle"), queueLength: (await this.read("queue", [])).length, current: await this.storage.getAlarm(), now: Date.now() });
    if (at === null) return;
    await this.storage.setAlarm(at);
    log({ event: "alarm_healed" });
  }

  /** Its health from what this object keeps (`health.js`). */
  async healthNow(now = Date.now()) {
    return healthOf({
      state: await this.read("state", "idle"),
      queue: await this.read("queue", []),
      queuedAt: await this.read("queuedAt"),
      freedAt: await this.read("freedAt"),
      batchMs: await this.read("batchMs", BATCH_MS),
      failStreak: await this.read("failStreak", 0),
      lastError: await this.read("lastError"),
      lastSkip: await this.read("lastSkip"),
      now,
    });
  }

  /**
   * The bot's health now; as it turns bad, its person is mailed by the bot through the gateway (`/runner/alert`), at
   * most once a day per problem. The turn is kept before the call, so two checks at once mail once; a call the gateway
   * never answered is put back, so the next check tries again, and a notice it refused stays owed (`alertDue`).
   */
  async checkHealth() {
    this.ctx.waitUntil(this.report());
    const now = Date.now();
    const health = await this.healthNow(now);
    const before = await this.read("health", { ok: true });
    const day = botRunner.spendDay(now);
    const alerts = await this.read("alerts");
    await this.storage.put("health", health.ok ? { ok: true } : { ok: false, why: health.why });
    const who = await this.read("who");
    if (who === null || !alertDue({ health, before, alerts, day, now })) return health;
    const sent = alerts?.day === day && Array.isArray(alerts.sent) ? alerts.sent : [];
    const tries = alerts?.day === day && alerts.owed?.why === health.why ? alerts.owed.tries : 0;
    await this.storage.put("alerts", { day, sent, owed: { why: health.why, tries: tries + 1, at: now } });
    const answer = await this.gateway("/runner/alert", { ...who, why: health.why, words: health.words });
    if (answer === null) {
      await this.storage.put({ health: before, alerts });
      return health;
    }
    if (answer.ok === true) await this.storage.put("alerts", { day, sent: [...sent, health.why] });
    log({ event: "alert", why: health.why, mailed: answer.ok === true });
    return health;
  }

  /** A run that could not start: counted into its health, its queue kept and tried again later. */
  async failedStart(lastError) {
    const failStreak = (await this.read("failStreak", 0)) + 1;
    const waiting = (await this.read("queue", [])).length > 0;
    await this.storage.put({ state: waiting ? "waiting" : "idle", lastError, lastSkip: null, failStreak, handedOff: false, retrying: true });
    if (waiting) await this.storage.setAlarm(Date.now() + retryMs(failStreak));
  }

  /**
   * The run going now is stopped: its container is destroyed, and the next poll (set for now) ends the run the way a
   * container that stopped early ends, keeping the queue so waiting mail starts the next run. Unlike reset, the kept
   * workspace stays. A bot with no run going is left as it is.
   */
  async stop() {
    const state = await this.read("state", "idle");
    if (state !== "running" && state !== "finishing") {
      log({ event: "run_stop", stopped: false, state });
      return { ok: true, stopped: false, state };
    }
    const running = boxOf(this.ctx).running;
    await this.storage.put("stoppedRun", (await this.read("run"))?.startedAt ?? null);
    if (running) await within(boxOf(this.ctx).destroy(), STEP_MS, "destroy").catch(() => null);
    await this.storage.setAlarm(Date.now());
    log({ event: "run_stop", stopped: true, state, containerRunning: running });
    return { ok: true, stopped: true, state };
  }

  /** The bot's kept workspace is dropped: its next run starts from a fresh container. */
  async reset() {
    const answer = await dropWorkspace(this.storage);
    log({ event: "workspace_reset", dropped: answer.dropped });
    return answer;
  }

  /** Today's limit raised by `usd`; a paused bot starts again now if mail is waiting. */
  async raise({ usd }) {
    const ledger = raise(ledgerFor(await this.read("ledger")), usd);
    await this.storage.put("ledger", ledger);
    if ((await this.read("state")) === "paused") {
      const waiting = (await this.read("queue", [])).length > 0;
      await this.storage.put({ state: waiting ? "waiting" : "idle", freedAt: Date.now() });
      if (waiting) await this.storage.setAlarm(Date.now());
    }
    this.ctx.waitUntil(this.report());
    return { raisedUsd: ledger.raisedUsd };
  }

  async alarm() {
    const kind = await this.read("kind");
    if (kind === "login") return this.endLogin();
    if (kind === TEX_KIND) return tickHelpers(this, log);
    const state = await this.read("state", "idle");
    if (state === "running" || state === "finishing") return this.poll();
    return this.start();
  }

  async start() {
    const who = await this.read("who");
    const queue = await this.read("queue", []);
    if (who === null || queue.length === 0) {
      await this.storage.put("state", "idle");
      await this.report();
      return;
    }
    await this.startRun(who, queue);
    await this.checkHealth().catch(() => null);
  }

  async startRun(who, queue) {
    const ledger = ledgerFor(await this.read("ledger"));
    await this.storage.put("ledger", ledger);
    // A pause held the queue on purpose, so its wait starts now (`health.js`).
    if ((await this.read("state")) === "paused") await this.storage.put("freedAt", Date.now());
    const generation = await this.read("generation");
    const answer = await this.gateway("/runner/start", {
      ...who,
      spentUsd: ledger.spentUsd,
      raisedUsd: ledger.raisedUsd,
      pausedMailed: ledger.pausedMailed,
      // SUPA-267: a person's waking line may start a run past the daily cap, bounded by today's count (gate.js).
      ...urgentAsk(queue, ledger),
      // This runner adds secrets outside the container; the gateway hands none to one that doesn't say so.
      inject: true, ...capabilities,
      ...(await fallbackAsk(this.storage)),
    });
    // A bot moved back to its own computer keeps nothing here.
    if (answer?.skip === "self-hosted") await dropWorkspace(this.storage);
    if (answer?.paused === true) {
      // A notice that did not reach the person is tried again at the next recheck, a few times a day.
      const pauseTries = (ledger.pauseTries ?? 0) + 1;
      await this.storage.put("ledger", { ...ledger, pauseTries, pausedMailed: answer.mailed !== false || pauseTries >= ALERT_TRIES });
      await this.storage.put("state", "paused");
      await this.storage.setAlarm(Date.now() + PAUSED_RECHECK_MS);
      return;
    }
    const run = answer?.run;
    if (run?.urgentExtra === true) await this.storage.put("ledger", { ...ledger, urgentExtra: ledger.urgentExtra + 1 });
    // Context didn't answer: the items are kept and tried again, never dropped (a routine or a wake has no other copy
    // that would start a run).
    if (answer === null) return this.failedStart("The runner couldn't reach Context. It will try again shortly.");
    if (!run || typeof run !== "object" || typeof run.model !== "string" || !run.env || typeof run.env !== "object") {
      // Nothing to run with: the mail stays in Context, and the bot reads it on its next run. A skip that is a fault
      // counts into its health (`health.js`); its person is told by mail.
      const skip = typeof answer?.skip === "string" ? answer.skip : null;
      const retry = retryMessage(skip, log);
      if (retry) return this.failedStart(retry);
      const neutral = NEUTRAL_SKIPS.has(skip);
      const failStreak = (await this.read("failStreak", 0)) + (neutral ? 0 : 1);
      await this.storage.put({ state: "idle", queue: [], queuedAt: null, lastSkip: skip, failStreak, lastError: SKIPS[skip] ?? "Context couldn't start the run. It will try again on the next mail." });
      return;
    }
    const unified = run.unified ?? queue.some((item) => item.unified === "1");
    // SUPA-309: a person's lines run alone, scoped to their threads; the rest stays queued for the follow-up run.
    run.coordinator = coordinatorOn(this.env.COORDINATOR, run, unified) && !((await this.read("coordinatorRestUntil", 0)) > Date.now());
    const { asks: taken, scope } = fastPath(queue, { on: reliableAsksOn(this.env) && !run.coordinator, unified });
    queue = taken;
    run.wakePlan = planIn(queue);
    const adapter = harnessOf(run.harness);
    if (!adapter) {
      await this.endRun(who, null, run);
      return this.failedStart("Unsupported harness. Work is waiting.");
    }
    const report = lifecycle(log, run.harness);
    this.#phase = null;
    run.countId = crypto.randomUUID();
    const count = countOf(who, run);
    await openCache(this.storage, count);
    const plan = egressPlan(run, count);
    const trialUntil = this.env.HELPER_WORKTREES === "0" && unified && !scope && run.checkoutTrial
      ? await claimTrial(this.storage, who, run.checkoutTrial, Date.now(), run.countId) : null;
    const env = runEnvOf(run, {
      // Who commits, and gh's placeholder; the GitHub token itself is an outbound intercept's (`run.secrets`).
      ...gitEnvOf(run.gitIdentity),
      PATH,
      HOME,
      MODEL: run.model,
      MCP_CONFIG: mcpConfigOf(run.mcpUrl),
      ...orchestrationEnv(adapter, who, run, unified, scope, personFirstOn(this.env.PERSON_FIRST), helperWorktreesOn(this.env.HELPER_WORKTREES)),
      ITEMS: queue.map((item) => JSON.stringify(item)).join("\n"),
    }, this.env);
    const secrets = plan.intercepts.filter((each) => each.kind === "inject").map((each) => each.props);
    if (leaksSecret(env, secrets)) {
      if (trialUntil) await revokeTrial(this.storage, null, run, "eligibility-failed");
      // Never started: a secret in the container's environment is one the bot could print.
      log({ event: "secret_in_env" });
      await this.endRun(who, null, run);
      await this.storage.put({ state: "idle", lastError: "The run was stopped before it started: a secret would have been visible to the bot." });
      return;
    }
    let opened;
    let stage = "eligibility";
    let quotaUnavailable = false;
    try {
      validateLaunch(adapter, { run, unified, env, secrets, log });
      stage = "openWorkspace";
      report(stage, "started", "opening");
      const container = boxOf(this.ctx);
      // A parked box takes the run when it may (`warm.js`); otherwise a leftover box goes first, as intercepts are
      // registered before a start.
      opened = await openBox(container, this.storage, plan, boxFor(Number(env.INBOX_HELPER_LIMIT), undefined, env.HELPER_CLASSES), Date.now(),
        githubPropsOf(this.env, this.ctx.id?.toString() ?? "", run.countId));
      adapter.onContainer?.(log, true);
      await container.setInactivityTimeout(keepAliveMs("run"));
      try {
        await (await container.exec(trustCommand(), { user: ROOT, stdout: "ignore", stderr: "ignore" })).exitCode;
      } catch {
        // Node still trusts the intercepts through NODE_EXTRA_CA_CERTS.
      }
      // A box without the loop (one kept from an older image) runs the old main session instead of ending at once.
      if (run.coordinator && !(await hasLoop(container))) {
        run.coordinator = false;
        Object.assign(env, orchestrationEnv(adapter, who, run, unified, scope, personFirstOn(this.env.PERSON_FIRST), helperWorktreesOn(this.env.HELPER_WORKTREES)));
        // Neither this box nor the copy it came from is used again: the next run starts from the current image.
        for (const key of ["workspace", "boxImage"]) await this.storage.delete(key);
        log({ event: "coordinator_missing" });
      }
      if (run.coordinator) await bringThreads(this, log);
      report(stage, "ok", opened.warm ? "warm" : opened.restored ? "restored" : opened.note ? "restore_fallback" : "fresh");
      stage = "authenticate";
      report(stage, "started", "checking");
      if (adapter.authenticate) await adapter.authenticate(container, run, (event) => {
        if (event?.event === "antigravity_setup" && event.stage === "quota" && event.reason === "quota_unavailable") quotaUnavailable = true;
        log(event);
      });
      report(stage, "ok", adapter.authenticate ? "profile_ready" : "configured");
      stage = "execute";
      if (trialUntil) {
        let ready = false;
        try {
          const check = await within(container.exec(["grep", "-q", "pendingOutside", "/usr/local/lib/helperPool.mjs"],
            {user: BOT_USER, stdout:"ignore", stderr:"ignore"}).then(p => p.exitCode), 5000, "trial monitor");
          ready = check === 0;
        } catch { /* A mismatched image does not implicate the model provider. */ }
        if (ready && Date.now() < trialUntil) {
          const { PROMPT, AGENTS } = orchestrationEnv(adapter, who, run, unified, scope, personFirstOn(this.env.PERSON_FIRST), true);
          Object.assign(env, { PROMPT, AGENTS, HELPER_WORKTREES: "1", CHECKOUT_TRIAL: run.countId, CHECKOUT_UNTIL: String(trialUntil) });
        } else await revokeTrial(this.storage, container, run, ready ? "expired" : "image-incompatible");
      }
      report(stage, "started", "launching");
      const process = await container.exec(runCommand(run.harness), { user: BOT_USER, cwd: `${HOME}/work`, stdout: "ignore", stderr: "ignore", env: { ...env, SECRET_NAMES: RUN_SECRETS.join(" ") } });
      const launchExit = await process.exitCode;
      if (Number.isInteger(launchExit) && launchExit !== 0) throw Error("Launcher failed");
    } catch {
      if (trialUntil) await revokeTrial(this.storage, null, run, ({
        eligibility:"eligibility-failed", openWorkspace:"open-failed", authenticate:"auth-failed"
      })[stage] ?? "launch-failed");
      if (stage === "openWorkspace" && !opened) adapter.onContainer?.(log, false);
      if (stage === "eligibility") report("authenticate", "failed", "denied");
      else report(stage, "failed", stage === "openWorkspace" ? "open_failed" : stage === "authenticate" ? "auth_failed" : "launch_failed");
      if (adapter.authenticate && boxOf(this.ctx).running) await boxOf(this.ctx).destroy().catch(() => null);
      await this.endRun(who, quotaUnavailable && run.environmentAccount ? { run, result: { limited: true } } : null, run);
      if (stage !== "openWorkspace" && !(quotaUnavailable && !stepIn(run) && run.environmentHealthyPeers === true)) await rest(this.storage, run);
      return this.failedStart("The run's container couldn't start. It will try again shortly.");
    }
    log({ event: "run_start", network: plan.network, intercepts: plan.intercepts.length, dropped: plan.dropped, ...(scope ? { fastPath: true, asks: queue.length } : {}) });
    const now = Date.now();
    // The waiting asks are in the orchestrator's inbox now; what it leaves untaken comes back when the run ends.
    // The asks (kinds and paths, no text) and the harness stay for the run's transcript, written when it ends.
    // Its preparation (repositories, setup) runs before the bot, so the run may last that much longer.
    const prepareMs = env.SETUP === "" && env.REPOS === "" ? 0 : (SETUP_SECONDS + CLONE_SECONDS * env.REPOS.split("\n").length) * 1000;
    const kept = { ...(trialUntil ? { trialUntil } : {}), generation, countId: run.countId, ...(count?.agentCacheFloor ? { agentCacheFloor: count.agentCacheFloor } : {}), unified, grants: grantsOf(run), ...(run.coordinator ? { coordinator: true, limitUsd: run.limitUsd - ledger.raisedUsd } : {}), helperLimit: Number(env.INBOX_HELPER_LIMIT), startedAt: now, model: run.model, price: priceIn(run), harness: typeof run.harness === "string" ? run.harness : "claude-code", backup: run.backup === true, fallback: run.fallback === true, step: stepIn(run), more: run.more === true, environmentAccount: typeof run.environmentAccount === "string" ? run.environmentAccount : null, environmentHealthyPeers: run.environmentHealthyPeers === true, accountLabel: labelIn(run), urgentExtra: run.urgentExtra === true, asks: queue, prepareMs, note: opened.note, /* host names only: what a refresh may replace (`refresh.js`) */
      injectHosts: [...new Set(plan.intercepts.filter((each) => each.kind === "inject").map((each) => each.host))], openRouterKey: openRouterKeyIn(plan), secretsAt: now,
      warmMinutes: warmMinutesOf(run.warmMinutes), shape: shapeOf(plan, boxFor(Number(env.INBOX_HELPER_LIMIT), undefined, env.HELPER_CLASSES)), ...(scope ? { scope } : {}) };
    await this.#handoff(async () => {
      // Deliveries can arrive between /runner/start and the container being ready. Subtract only the
      // snapshot actually included in ITEMS, and signal all later revisions to this same run.
      const pending = (await this.read("queue", [])).filter((item) => !coversSignal(queue, item));
      this.#box = { claims: [], quick: [] };
      await this.storage.put({ state: "running", queue: pending, queuedAt: pending.length ? now : null, run: kept, lastRunAt: now, lastError: opened.note, lastSkip: null });
      await this.storage.setAlarm(now + POLL_MS);
      if (pending.length) await this.#forward(kept, pending);
    });
  }

  async poll() {
    let run = await this.read("run", { startedAt: 0, model: "" });
    const container = boxOf(this.ctx);
    const report = lifecycle(log, run.harness);
    let exit = null;
    if (container.running) {
      try {
        const out = await within(container.exec(pollCommand(true), { stderr: "ignore" }).then((p) => p.output()), STEP_MS, "poll");
        const rawPoll = decode(out.stdout);
        this.#box = boxWork(rawPoll);
        const status = await observe(this.storage, run, rawPoll);
        exit = parseExit(status);
        if (run.trialUntil) await recordTrial(this.storage, container, run, rawPoll, exit !== null);
        if (status !== this.#phase && (status === "preparing" || status === "executing")) {
          this.#phase = status;
          if (status === "preparing") report("prepareEnvironment", "started", "preparing");
          else report("execute", "started", "running");
        }
        const now = Date.now();
        if (exit === null && run.startedAt > 0 && now - this.#lastHeartbeatAt >= HEARTBEAT_MS) {
          this.#lastHeartbeatAt = now;
          log(heartbeatOf({ run, who: await this.read("who"), status, helpers: await sampleFor(this.storage, run.startedAt), probe: parseProbe(rawPoll), now }));
        }
      } catch {
        if (run.trialUntil) await revokeTrial(this.storage, container, run, "poll-failed");
        exit = null;
      }
      if (exit === null && Date.now() < run.startedAt + RUN_SECONDS * 1000 + GRACE_MS + (Number(run.prepareMs) || 0)) {
        await this.signal(run);
        await saveThreads(this, run, log);
        await logReplyEnds({ container, storage: this.storage, run, log });
        if (refreshDue(run)) await this.refreshCredentials(run).catch(() => null);
        await this.storage.setAlarm(Date.now() + POLL_MS);
        this.ctx.waitUntil(this.report());
        return;
      }
    }
    // From here mail is queued again, so nothing lands in an inbox that is about to go.
    await this.#handoff(async () => {
      await this.storage.put("state", "finishing");
      run = await this.read("run", run);
    });
    let leftover = [];
    let unreadable = true;
    let cut = false;
    if (container.running) {
      await logReplyEnds({ container, storage: this.storage, run, log });
      try {
        const out = await within(container.exec(leftoverCommand(), { stderr: "ignore" }).then((p) => p.output()), STEP_MS, "leftover");
        leftover = itemsOf(decode(out.stdout));
        unreadable = out.exitCode !== undefined && out.exitCode !== 0;
        // A short run held background work back (`personFirst.mjs`): not an item, but how the run ended.
        cut = leftover.some((item) => item.type === "cutoff");
        leftover = leftover.filter((item) => item.type !== "cutoff");
      } catch {
        leftover = [];
      }
    }
    const { signals: untaken, rest } = splitSignals(leftover, run, exit === 0);
    leftover = rest;
    // Read before the box is swept; a coordinator's next run starts with what this one never told it.
    const signals = run.coordinator && signalsOn(this.env.COORDINATOR_SIGNALS) ? [...untaken, ...await lastSignals(this, run, { clean: exit === 0 })] : [];
    if (signals.length) log({ event: "signals_queued", queued: signals.length });
    let preparation = "";
    if (container.running) {
      try {
        preparation = decode((await within(container.exec(prepareCommand(), { stderr: "ignore" }).then((p) => p.output()), STEP_MS, "prepare")).stdout).trim();
      } catch {
        preparation = "";
      }
    }
    let result = {};
    if (exit !== null) {
      try {
        result = parseResult(decode((await within(container.exec(resultCommand(), { stderr: "ignore" }).then((p) => p.output()), STEP_MS, "result")).stdout));
      } catch {
        result = {};
      }
    }
    // How the model's own run ended, in counts and flags only: a run that saves no transcript still says whether the
    // model wrote anything, how many turns it took and how it stopped (Workhorse, 2026-12-17).
    log({ event: "run_result", exit, subtype: typeof result.subtype === "string" ? result.subtype.slice(0, 40) : null,
      isError: result.is_error === true, turns: Number.isSafeInteger(result.num_turns) ? result.num_turns : null,
      memory: runDiagnostics(result).memory ?? null,
      modelExit: result.modelExit ?? null, poolFailed: result.poolFailed === true, helpersAllFailed: result.helpersAllFailed === true, limited: result.limited === true,
      outRows: Number.isSafeInteger(result.outRows) ? result.outRows : null, outBytes: Number.isSafeInteger(result.outBytes) ? result.outBytes : null,
      outKeys: Array.isArray(result.outKeys) ? result.outKeys.filter((k) => typeof k === "string" && /^[a-z_]{1,30}$/.test(k)).slice(0, 12) : null,
      errBytes: Number.isSafeInteger(result.errBytes) ? result.errBytes : null,
      errClass: typeof result.errClass === "string" && /^[a-z0-9-]{1,30}$/.test(result.errClass) ? result.errClass : null,
      outTypes: Array.isArray(result.outTypes) ? result.outTypes.filter((t) => typeof t === "string" && /^[a-z_./]{0,61}$/.test(t)).slice(0, 8) : null });
    const prepared = prepareErrorOf(preparation);
    const diagnostics = runDiagnostics({ ...result, helpers: await sampleFor(this.storage, run.startedAt) });
    reportExecution(report, preparation, diagnostics, exit, container.running, this.#phase);
    // What the run said and did, saved beside the bot's card; read before the container goes, sent before the grant ends.
    if (run.trialUntil) {
      // All terminal inputs are known here. Deliver the verdict and events before the
      // workspace sweep removes the only copy of the transcript and exit files.
      const stopped = exit === null && (await this.read("stoppedRun")) === run.startedAt;
      const lastError = exit === null ? "stopped" : errorOf(exit, result) ?? prepared ?? run.note ?? null;
      await finishTrial(this.storage, container, run, { stopped, exit, lastError, preparation, result });
      const observed = await trialSnapshot(this.storage).catch(() => null);
      if (observed?.id === run.countId && observed.reason) diagnostics.trialReason = observed.reason;
    }
    await this.transcript(await this.read("who"), run, exit, diagnostics);
    // Before the box is swept or destroyed, whatever became of the run.
    await saveThreads(this, run, log, { all: true });
    const adapter = harnessOf(run.harness);
    let kept = null;
    if (container.running && adapter && exit !== null) {
      kept = await keepWorkspace(container, this.storage, { startedAt: run.startedAt, harness: run.harness, report });
      log({ event: "workspace_keep", ...kept });
    } else {
      const reason = container.running ? "timeout" : "stopped";
      report("cleanCredentials", "skipped", reason);
      report("keepWorkspace", "skipped", reason);
    }
    if (diagnostics.helpers) log({ event: "helper_pool", harness: run.harness, ...diagnostics.helpers });
    const took = measured(run, result, await this.read("tally"));
    const spend = runCost(run, took);
    const ledger = charge(ledgerFor(await this.read("ledger")), spend);
    const used = runUsage(run, took);
    // Unread days are left as they are, not written over.
    const days = await this.counted("usageDays");
    const usageDays = days === undefined ? null : keepUsage(days, ledger.day, run, used);
    // Someone stopped it (`bot_run stop`): not a crash, so its health, its backup and its retries stay as they were.
    const stopped = exit === null && (await this.read("stoppedRun")) === run.startedAt;
    // A coordinator that never reached its tools: the way it ran is at fault, not its model, so the next run is an ordinary one.
    const blind = neverReached(run, result);
    if (blind) await this.storage.put("coordinatorRestUntil", Date.now() + COORDINATOR_REST_MS);
    const lastError = stopped ? await this.read("lastError") : (exit === null ? (container.running ? errorOf(124, result) : "The run's container stopped before the run finished.") : errorOf(exit, result)) ?? prepared ?? run.note ?? null;
    await this.endRun(await this.read("who"), { run, kept, result });
    const handedOff = await restAfterRun(this.storage, run, { exit, result, stopped: stopped || blind });
    await this.#handoff(async () => {
      // SUPA-309 exit gate: person asks the final read still lists as waiting on the bot are owed, not finished.
      const owed = settleOwed({ on: reliableAsksOn(this.env), run, leftover, tries: await this.read("owedTries", {}), streak: await this.read("owedStreak", 0) });
      leftover = owed.leftover;
      if (owed.owed || run.scope) log({ event: "asks_owed", owed: owed.owed, queued: owed.items.length, gaveUp: owed.gaveUp, streak: owed.streak, fastPath: Boolean(run.scope) });
      const pending = await this.read("queue", []);
      const now = Date.now();
      const queue = [];
      // Only restore signals actually delivered. The container cannot promote an item or mint new wakes.
      for (const item of leftover) {
        const original = run.asks?.find((ask) => coversSignal([ask], item));
        if (original && original.type !== "continuation") queue.push(original);
      }
      // A failed read, interrupted run or explicit continuation needs a fresh check against Context.
      // Never replay a taken task blindly. A persistent failure goes to the same health alert as a crash.
      const unfinished = run.unified && (unreadable || exit !== 0 || result.is_error || leftover.length > 0);
      // Keep only bounded metadata for recent successful deliveries. A stale retry after shutdown is
      // then a no-op, but a newer revision, a promotion or an unverified run still gets through.
      if (run.unified && !unfinished) {
        const verified = run.asks.filter((item) => item.version);
        await this.storage.put("receipts", verified.reduce(enqueue, await this.read("receipts", [])));
      }
      // A clean run that ended at its short-run cutoff, after progress, left the rest on purpose: not counted.
      const short = cutShort({ cut, unreadable, exit, result });
      const counted = countsTowardPark({ unreadable, exit, result, leftover }) && !short && !stopped;
      const retries = nextContinuations({ unfinished, pending: pending.length, counted, previous: await this.read("continuations", 0) });
      const parked = retries > 3;
      // A clean model run whose last inbox read failed did its work: the continuation reconciles it, uncounted.
      const reconcileOnly = lastError !== null && result?.modelExit === 0 && result?.inboxStage === "end" && !result?.poolFailed;
      let failStreak = lastError === null && !stopped ? 0 : stopped || reconcileOnly || stoppedWorking({ exit, result }) || result?.limited === true || handedOff ? await this.read("failStreak", 0) : (await this.read("failStreak", 0)) + 1;
      let error = lastError;
      if (parked && restsQuietly({ unreadable, exit, result, leftover })) log({ event: "continuations_rested", retries });
      else if (parked) {
        error = "The inbox still needs reconciliation after three retries. " + (lastError ?? "Check the latest session and wake the bot again.");
        failStreak = Math.max(failStreak, 4);
      }
      if (unfinished && !parked && !queue.length) {
        const urgent = run.asks?.some((item) => item.urgency === "urgent");
        queue.push({ type: "continuation", unified: "1", ...(urgent ? { urgency: "urgent" } : {}) });
      }
      // A fast run's follow-up takes the background and bot work it left out; owed asks run even on a parked inbox.
      const waiting = [...owed.items, ...(parked ? [] : [...[...queue, ...pending].map((item) => (reliableAsksOn(this.env) ? missedRun(item) : item)), ...signals, ...(owed.followUp ? [FOLLOW_UP] : [])])].reduce(enqueue, []);
      const queuedAt = waiting.length ? ((await this.read("queuedAt")) ?? now) : null;
      await this.storage.put({ ledger, ...(usageDays ? { usageDays } : {}), queue: waiting, queuedAt, freedAt: now, lastError: error, failStreak, handedOff, retrying: true, continuations: parked ? 0 : retries, state: waiting.length ? "waiting" : "idle", owedTries: owed.tries, owedStreak: owed.streak });
      await this.storage.delete("run");
      let next = null;
      if (waiting.length) {
        const urgent = waiting.some((item) => item.urgency === "urgent");
        const due = queuedAt + await this.read("batchMs", BATCH_MS);
        const retry = retries > 1 || (retries === 1 && !urgent && (unreadable || exit !== 0 || result.is_error));
        const failOverPeer = movesOn(run, result);
        next = failOverPeer || (blind && retries < 2) ? now : result?.limited === true && !handedOff ? now + LIMITED_RETRY_MS : owed.items.length || owed.followUp || ((short || urgent || signals.length > 0 || waiting.some((item) => item.soon === "1")) && !retry) ? now : retry ? now + retryMs(retries) : Math.max(now, due);
        await this.storage.setAlarm(next);
      }
      // A run that settled its inbox left nothing undone. One that failed did, unless another takes it up at once.
      const failed = (exit !== 0 || result.is_error === true) && !(next !== null && next - now < POLL_MS);
      const before = run.unified && !unfinished ? [] : await this.read("stoppedWork", []);
      await this.storage.put("stoppedWork", stoppedWork({ run, box: this.#box ?? undefined, failed, stopped: before, now }));
      this.#box = null;
    });
    log({ event: "run_end", spentUsd: spend.costUsd, exit, codexFailure: runDiagnostics(result).codexFailure, codexCause: runDiagnostics(result).codexCause, bot: (await this.counted("who"))?.bot ?? null,
      harness: run.harness ?? null, model: run.model, ...accountOf(run), seconds: run.startedAt > 0 ? Math.round((Date.now() - run.startedAt) / 1000) : null,
      wokenBy: wokenBy(run.asks), ...used });
    await this.checkHealth().catch(() => null);
  }

  /**
   * Reads the run's visible events from the harness's output and hands them to the gateway, which scrubs them again
   * and writes `bots/<owner>/<bot>/sessions/<UTC timestamp>.md` as the bot. Best effort: a run is never failed by it.
   */
  async transcript(who, run, exit, diagnostics) {
    const reader = readerOf(run.harness ?? "claude-code");
    if (!who || reader === null) return;
    let events = [];
    let bytes = 0;
    try {
      if (boxOf(this.ctx).running) {
        const stdout = decode((await within(boxOf(this.ctx).exec(transcriptCommand(), { user: BOT_USER, env: { PATH, HOME, READER: reader }, stderr: "ignore" }).then((p) => p.output()), STEP_MS, "transcript")).stdout);
        const failed = readerErrorOf(stdout);
        // The reader's own error name and message only: never the stream, never transcript text.
        if (failed) log({ event: "transcript_reader_failed", name: failed.name, message: failed.message });
        bytes = stdout.length;
        events = eventsOf(stdout);
      }
    } catch {
      events = [];
    }
    const answer = await this.gateway("/runner/transcript", {
      workspaceId: who.workspaceId,
      bot: who.bot,
      owner: who.owner,
      botName: who.botName,
      harness: run.harness ?? "claude-code",
      model: run.model,
      startedAt: run.startedAt,
      endedAt: Date.now(),
      exit, diagnostics,
      asks: Array.isArray(run.asks) ? run.asks : [],
      events,
    });
    // How much the reader answered: an answer with no events read means it was cut short or unreadable.
    log({ event: "transcript", saved: answer?.ok === true, events: events.length, bytes });
  }

  /** Fresh credentials for a run past REFRESH_MS (`refresh.js`): asked for as a start is, swapped only on hosts it has. */
  async refreshCredentials(run) {
    // Marked first, as a failed try, so one that is refused, fails or never ends waits its turn and never runs every poll.
    const tries = (Number(run.refreshTries) || 0) + 1;
    const mark = (fields) => this.#handoff(async () => {
      const live = await this.read("run");
      if (live?.startedAt === run.startedAt) await this.storage.put("run", { ...live, ...fields });
    });
    await mark({ secretsAt: Date.now(), refreshTries: tries });
    const who = await this.read("who");
    if (!who) return;
    const ledger = ledgerFor(await this.read("ledger"));
    // pausedMailed: a run at its limit was mailed about by its start; a refresh never mails.
    const answer = await this.gateway("/runner/start", { ...who, spentUsd: ledger.spentUsd, raisedUsd: ledger.raisedUsd,
      pausedMailed: true, inject: true, ...capabilities, ...refreshAsk(run),
      // A run let past the cap for a person's urgent line keeps its keys; it was counted once, when it started.
      ...(run.urgentExtra === true ? { urgentHuman: true, urgentExtra: Math.max(0, ledger.urgentExtra - 1) } : {}) });
    // Kept before the swap, used or not: the run's end names it, so it never outlives the run.
    if (typeof answer?.run?.grant === "string") await mark({ grants: grantsOf(run, answer) });
    const github = githubPropsOf(this.env, this.ctx.id?.toString() ?? "", run.countId ?? run.generation);
    const swap = swapInjects(boxOf(this.ctx), refreshedInjects(run, answer, countOf(who, run), github));
    const failed = refreshFailed(answer, swap);
    log({ event: "credentials_refresh", ...swap, skip: typeof answer?.skip === "string" ? answer.skip.slice(0, 40) : null, ...(failed ? { tries } : {}) });
    if (!failed) await mark({ refreshTries: 0 });
    else if (gaveUp(tries)) await this.tellCutOff(who);
  }

  /** The bot's person hears, at most once a day, that a run lost its sign-in and the tries to renew it are used up. */
  async tellCutOff(who) {
    const why = "cut off";
    const day = botRunner.spendDay(Date.now());
    const alerts = await this.read("alerts");
    const today = alerts?.day === day ? alerts : { day, sent: [] };
    if (today.sent?.includes(why)) return;
    const answer = await this.gateway("/runner/alert", { ...who, why });
    if (answer?.ok === true) await this.storage.put("alerts", { ...today, sent: [...(today.sent ?? []), why] });
    log({ event: "alert", why, mailed: answer?.ok === true });
  }

  /** The run's own grants end and its container goes. Best effort: a grant expires on its own within the hour. */
  async endRun(who, ended = null, run = ended?.run) {
    const grants = grantsOf(run);
    const rateLimited = Boolean(ended?.run?.environmentAccount && hitLimit(ended?.result));
    if (who) await this.gateway("/runner/end", { workspaceId: who.workspaceId, bot: who.bot, owner: who.owner, ...(grants.length > 0 ? { grants } : {}), ...(rateLimited ? { environmentAccount: ended.run.environmentAccount, harness: ended.run.harness, rateLimited: true } : {}) }).catch(() => null);
    // A card with warm_minutes keeps its swept box running for the next run (`warm.js`); anything else destroys it.
    const warm = ended ? await park(boxOf(this.ctx), this.storage, ended.run, ended.kept, Date.now(),
      githubPropsOf(this.env, this.ctx.id?.toString() ?? "", ended.run.countId ?? ended.run.generation)) : null;
    if (warm?.parked) return log({ event: "warm_parked", minutes: ended.run.warmMinutes });
    if (warm && warm.why !== "off") log({ event: "warm_skipped", why: warm.why });
    if (boxOf(this.ctx).running) await within(boxOf(this.ctx).destroy(), STEP_MS, "destroy").catch(() => null);
  }

  async gateway(path, body) {
    try {
      const response = await within(this.env.GATEWAY.fetch(
        new Request(`https://gateway${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      ), STEP_MS, "gateway");
      return await within(response.json(), STEP_MS, "gateway");
    } catch {
      return null;
    }
  }

  // The helpers of a bot on Tex, in an object of their own (`texHelpers.js`); the spend is told to the bot's own.
  assignHelper(ask) { return assignHelper(this, ask); }
  helperStatus(ask) { return helperStatus(this, ask); }
  messageHelper(ask) { return messageHelper(this, ask); }
  cancelHelper(ask) { return cancelHelper(this, ask); }
  helperSpend(ask) { return helperSpend(this, ask); }

  /** One answer of the run going now, as its intercept counted it (`answerCount.js`). One for a run that has ended is left out. */
  async answered({ run, ...answer }) {
    if ((await this.read("run"))?.countId === run) await this.storage.put("tally", tallyWith(await this.read("tally"), run, answer));
  }

  cacheStep(input) { return cacheStep(this.storage, input); }

  // Sign-in and probes use dedicated objects. Neither can restore a bot snapshot or reach its MCP grant.
  antigravity(ask) { return this.#handoff(() => agyAction(this, this.ctx, ask)); }

  deviceStart() {
    return this.#handoff(() => startDeviceLogin(this));
  }

  deviceCheck(loginId) {
    return this.#handoff(() => checkDeviceLogin(this, loginId));
  }

  async probe({ secret, env, model, harness }) {
    const command = harnessOf(harness)?.probe;
    if (!command) return { ok: false };
    const box = boxOf(this.ctx);
    const plan = egressPlan({ environment: { network: "none" }, secrets: [secret] });
    if (plan.intercepts.length !== 1) return { ok: false };
    try {
      registerEgress(box, plan, githubPropsOf(this.env, this.ctx.id?.toString() ?? "", crypto.randomUUID()));
      box.start(freshOptions(box, { enableInternet: false }));
      await box.setInactivityTimeout(90000);
      await (await box.exec(trustCommand(), {user:ROOT, stdout:"ignore",stderr:"ignore"})).exitCode;
      const proc = await box.exec(["bash","-c",command], {user:BOT_USER, cwd:HOME, env:runEnvOf({env},{HOME,PATH,MODEL:model}),stdout:"ignore",stderr:"ignore"});
      return { ok: (await proc.exitCode) === 0 };
    } finally {
      if (box.running) await box.destroy().catch(() => null);
    }
  }

  // ── Claude sign-in ──

  async screen() {
    const out = await (await boxOf(this.ctx).exec(loginScreenCommand(), { user: BOT_USER, stderr: "ignore" })).output();
    return decode(out.stdout);
  }

  loginStart() { return startClaudeLogin(this); }

  loginFinish(ask) { return finishClaudeLogin(this, ask); }

  /** Ends the sign-in `loginId` names, or whichever is open when none is named (its alarm); never a newer one. */
  async endLogin(loginId) {
    if (loginId !== undefined && (await this.read("login"))?.loginId !== loginId) return;
    await this.storage.delete("login");
    if (boxOf(this.ctx).running) await boxOf(this.ctx).destroy().catch(() => null);
  }
}

/** Ids and counts only: never a key, a token, a code or a line of mail. */
export function log(fields) {
  try {
    console.log(JSON.stringify({ worker: "bot-runner", ...fields }));
  } catch {
    // Logging never breaks a run.
  }
}
