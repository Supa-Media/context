/**
 * One simulated day: the bots, their Durable Objects and boxes, the stand-in Context and the trouble thrown at them.
 *
 * `loadCode` imports the runner and gateway from a checkout, so the same day can be played against two versions.
 * A `Host` is what Cloudflare gives one bot: storage and an alarm that outlive a restart, and a container.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { register } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stagehands } from "./bots.mjs";
import { Box } from "./box.mjs";
import { Clock, Scope, currentScope, installGlobals, runIn, seeded } from "./clock.mjs";
import { Context, WORKSPACE } from "./context.mjs";
import { Orchestrated } from "./orchestrated.mjs";
import { Ledger } from "./projects.mjs";
import { MEASURED, Meter } from "./tokens.mjs";

const MINUTE = 60_000;
let hooked = false;

/** The runner's and the gateway's own modules, from the checkout at `root`. */
export async function loadCode(root) {
  if (!hooked) register(new URL("./hooks.mjs", import.meta.url));
  hooked = true;
  const from = (path) => import(pathToFileURL(join(root, path)).href);
  const has = (path) => existsSync(join(root, path));
  const runner = "infra/bot-runner/src";
  const gateway = "apps/mcp/src";
  const [worker, scripts, harnesses, ledger, work, helperPool, humanReply, stream, transcript] = await Promise.all(
    ["index.js", "scripts.js", "harnesses.js", "ledger.js", "work.mjs", "helperPool.mjs", "humanReply.mjs", "streamUsage.js", "transcript.js"].map((file) => from(`${runner}/${file}`)),
  );
  // Files an older or newer checkout may not have.
  const [plan, signals, coordinator, coordinatorTools, threadMessages, helperMessages, threadRecords] = await Promise.all(["humanReplyPlan.mjs", "signals.js", "coordinator.mjs", "coordinatorTools.mjs", "threadMessages.mjs", "helperMessages.mjs", "threadRecords.mjs"].map((file) => (has(`${runner}/${file}`) ? from(`${runner}/${file}`) : null)));
  const [deliver, gate, workList, mailUrgency, botWake, hookClearance, mail, privacy, engine, folders] = await Promise.all([
    "botRunner/deliver.js", "botRunner/gate.js", "orient/workList.js", "workspaceStore/mailUrgency.js", "workspaceStore/botWake.js",
    "workspaceStore/hookClearance.js", "tools/notes/mail.js", "store/privacyAuthority.js", "privacy/engine.js",
  ].map((file) => from(`${gateway}/${file}`)).concat(from("packages/shared/src/botFolders.cjs")));
  const workWake = has(`${gateway}/workspaceStore/workWake.js`) ? await from(`${gateway}/workspaceStore/workWake.js`) : null;
  const [{ default: botRunner }, { default: modelClasses }] = await Promise.all(["botRunner.cjs", "modelClasses.cjs"].map((file) => from(`packages/shared/src/${file}`)));
  const [{ withServedTree }, { createMemoryStore }] = await Promise.all([from("apps/mcp/test/servedTree.mjs"), from("apps/mcp/test/gmailSync/fixtures.mjs")]);
  const commands = new Map([
    [scripts.trustCommand()[2], "trust"], [scripts.runCommand("claude-code")[2], "launch"], [scripts.inboxCommand()[2], "inbox"],
    [scripts.pollCommand(true)[2], "poll"], [scripts.leftoverCommand()[2], "leftover"], [scripts.prepareCommand()[2], "prepare"],
    [scripts.resultCommand()[2], "result"], [transcript.transcriptCommand()[2], "transcript"], [scripts.sweepCommand("claude-code")[2], "sweep"],
    ...(signals ? [[signals.readCommand()[2], "readThreads"], [signals.pullsCommand()[2], "pulls"], [signals.burstCommand()[2], "burst"]] : []),
    ...(plan ? [[plan.humanInboxCommand()[2], "humanInbox"]] : []),
  ]);
  // Until the helper pool writes `threads.json` itself, the box writes it for the bots whose card asks for threads.
  const poolWritesThreads = readFileSync(join(root, runner, "helperPool.mjs"), "utf8").includes("threads.json");
  return {
    poolWritesThreads, coordinator, coordinatorTools, threadMessages, helperMessages, threadRecords,
    worker, harnesses, ledger, work, helperPool, humanReply, plan, commands, streamUsage: stream.streamUsage,
    boxes: botRunner.BOXES, boxFor: botRunner.boxFor,
    /** The model a helper of this size runs on, as the gateway and the box work it out from the card. */
    modelFor: (card, size) => {
      const { harness, model, billing } = botRunner.runSettings(card);
      return work.helperModel(size, JSON.stringify(modelClasses.modelClassesOf(card, { harness, model, provider: botRunner.providerOf(billing), modelOf: botRunner.modelOf })), model);
    },
    gateway: { deliver, gate, workList, mailUrgency, botWake, workWake, hookClearance, botFolders: folders.default, notices: { toolMailNote: mail.toolMailNote, withPrivacyAuthority: privacy.withPrivacyAuthority, PrivacyOverrides: engine.PrivacyOverrides, withServedTree, createMemoryStore } },
  };
}

/** One bot's Durable Object and what it keeps across restarts. */
class Host {
  constructor(world, bot) {
    this.world = world;
    this.bot = bot;
    this.name = bot.name;
    this.cardPath = `bots/${bot.owner.slice(1)}/${bot.mail}/about.md`;
    this.card = {
      bot: bot.name, mail_name: bot.mail, kind: "agent", belongs_to: bot.owner, runs_on: "cloudflare", harness: "claude-code", billing: "subscription",
      model: bot.model, daily_limit: String(bot.limit), helper_limit: String(bot.helpers), batch_minutes: String(bot.batch), warm_minutes: String(bot.warm ?? 0),
      ...bot.card, ...world.cardFields,
    };
    this.data = new Map();
    /** The bot's home folder: part of the kept workspace, so it outlives a run and its box. */
    this.home = mkdtempSync(join(tmpdir(), "runner-sim-home-"));
    /** What the box runs, which a deploy changes: a workspace kept on another one is thrown away. */
    this.image = "simulated@sha256:0";
    this.alarm = null;
    this.box = null;
    this.runs = 0;
    this.limitedUntil = 0;
    /** How many more main sessions read their list and end with all of it left. */
    this.leaves = 0;
    this.brokenStarts = 0;
    /** What its turns cost, by the runner's own day. */
    this.spent = {};
    /** The bot on an orchestrator of its own (`orchestrated.mjs`), or null on the runner. */
    this.system = world.orchestrator ? new Orchestrated(this, world.orchestrator) : null;
    this.#wake();
  }

  /** A new life of the object: the same storage, alarm and box, none of the old one's code still running. */
  #wake() {
    this.scope?.end();
    this.scope = new Scope();
    if (this.system) {
      this.object = this.system.wake(this.#ctx(this.scope));
      return;
    }
    this.object = runIn(this.scope, () => new this.world.code.worker.BotRunnerKept(this.#ctx(this.scope), {
      GATEWAY: { fetch: (request) => this.world.gatewayDoor(request) },
      RESTART_RETRY: "1", RELIABLE_ASKS: "1", PERSON_FIRST: "1", HEAVY_LOCK: "1", HELPER_CLASSES: "1", HUMAN_REPLY_SLOT: "1", ...this.world.switches,
    }));
  }

  restart() {
    const cutOff = this.alarming;
    this.alarming = false;
    this.#wake();
    // Cloudflare runs an alarm again when its object went away before it finished.
    if (cutOff) this.#arm(this.world.clock.now + 2000);
  }

  #arm(at) {
    this.world.clock.cancel(this.timer);
    this.alarm = at;
    this.timer = at === null ? null : runIn(null, () => this.world.clock.at(at, () => this.#ring()));
  }

  /** Calls the object as Cloudflare does. What an orchestrator's code throws there is its flaw. */
  ask(method, ...args) {
    const { scope, object, system } = this;
    const work = () => runIn(scope, async () => object[method](...args));
    return system ? system.guarded(method, work) : work();
  }

  async #ring(tries = 0) {
    if (this.alarming) {
      this.timer = this.world.clock.after(1000, () => this.#ring(tries));
      return;
    }
    const { scope } = this;
    this.alarm = null;
    this.alarming = true;
    try {
      await this.ask("alarm");
      if (this.scope === scope) this.alarming = false;
    } catch {
      if (this.scope !== scope) return;
      this.alarming = false;
      if (tries < 6 && this.alarm === null) {
        this.alarm = this.world.clock.now + 2000 * 2 ** tries;
        this.timer = this.world.clock.at(this.alarm, () => this.#ring(tries + 1));
      }
    }
  }

  #ctx(scope) {
    const host = this;
    const never = new Promise(() => {});
    /** An object that was restarted never hears back, so its old code goes no further. */
    const living = (work) => async (...args) => (scope.ended ? never : work(...args));
    return {
      storage: {
        get: living((key) => structuredClone(host.data.get(key))),
        put: living((key, value) => {
          for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) host.data.set(k, structuredClone(v));
        }),
        delete: living((key) => host.data.delete(key)),
        getAlarm: living(() => host.alarm),
        setAlarm: living((at) => host.#arm(at)),
      },
      container: this.#container(living),
      waitUntil: () => {},
      blockConcurrencyWhile: (work) => work(),
      exports: { InjectSecrets: () => ({}), AllowHost: () => ({}) },
    };
  }

  #container(living) {
    const host = this;
    return {
      get running() { return host.box !== null; },
      get images() { return { base: host.image }; },
      start({ instance } = {}) {
        if (host.brokenStarts > 0) {
          host.brokenStarts -= 1;
          throw new Error("no capacity");
        }
        host.box = new Box(host.world, host, instance);
        host.#stayUp();
      },
      setInactivityTimeout: living((ms) => {
        host.idleMs = ms;
        host.#stayUp();
      }),
      exec: living((argv, options) => {
        if (host.box === null) throw new Error("the container is not running");
        host.#stayUp();
        return host.box.exec(argv, options);
      }),
      destroy: living(() => host.crash()),
      snapshotContainer: living(async () => {
        await host.world.clock.sleep(8000);
        return { id: "snapshot" };
      }),
      interceptOutboundHttps() {},
      interceptOutboundHttp() {},
    };
  }

  /** Cloudflare stops a box nothing has asked anything of for its inactivity time: how a kept box ends. */
  #stayUp() {
    const { clock } = this.world;
    clock.cancel(this.idle);
    this.idle = runIn(null, () => clock.after(this.idleMs ?? 10 * MINUTE, () => this.crash()));
  }

  /** The container ends, whoever ended it. */
  crash() {
    this.world.clock.cancel(this.idle);
    this.box?.end();
    this.box = null;
  }

  get state() { return (this.system ? this.system.said.state : this.data.get("state")) ?? "idle"; }

  get health() { return this.system ? this.system.said.health : this.data.get("health"); }

  /** The runner's own day, and whether what the bot spent in it has reached its card's limit. */
  get day() { return this.world.code.ledger.ledgerFor(null, this.world.clock.now).day; }

  get overLimit() { return (this.spent[this.day] ?? 0) >= Number(this.card.daily_limit); }
}

export class World {
  constructor(code, { seed = 1, bots, start = Date.UTC(2027, 0, 12, 14), exact = false, switches = {}, cardFields = {}, orchestrator = null, starts = 1, readIn = 0, tokens = MEASURED }) {
    this.code = code;
    this.seed = seed;
    this.exact = exact;
    this.switches = switches;
    /** The share of the work a coordinator starts threads for by itself. Real ones leave some of it (Dec 25, 2026). */
    this.starts = starts;
    /** Minutes a helper reads before its first ask on a project, for the asks `--related` gives. */
    this.readIn = readIn;
    /** What each helper's conversation has done: `{ asks, projects }`, the same one when it goes on or is reopened. */
    this.conversations = new Map();
    // Beside the box coordinator an orchestrator gets that bot's card: the gateway reads the line when it delivers mail.
    this.cardFields = orchestrator ? { ...cardFields, coordinator: "on" } : cardFields;
    /** What runs the bots in the runner's place (`orchestrated.mjs`), or null. */
    this.orchestrator = orchestrator;
    this.random = seeded(seed);
    this.clock = new Clock(start);
    this.start = start;
    installGlobals(this.clock, seeded(seed ^ 0x5eed));
    this.faults = [];
    this.stalls = [];
    this.stops = [];
    this.items = [];
    this.errors = [];
    /** What an orchestrator's own code threw: its fault, not the simulator's. */
    this.flaws = [];
    /** Helpers started past a daily limit, by bot. */
    this.pastLimit = {};
    this.samples = [];
    this.tokens = { main: 0, wake: 0, helper: 0, reply: 0 };
    this.turns = [];
    /** What the played conversations would use, estimated from real ones (`tokens.mjs`). */
    this.meter = new Meter(tokens);
    /** Which project each model answer was for (`projects.mjs`). */
    this.ledger = new Ledger();
    this.outageUntil = 0;
    this.slowUntil = 0;
    this.logs = [];
    /** What GitHub answers for `owner/repo#12`: `{ pull, merged, red }`. */
    this.pulls = new Map();
    this.hosts = bots.map((bot) => new Host(this, bot));
    this.context = new Context(this);
    this.play = stagehands(this);
    this.#watch();
  }

  host(mail) {
    return this.hosts.find((host) => host.bot.mail === mail);
  }

  minute(at = this.clock.now) {
    return Math.round((at - this.start) / MINUTE);
  }

  contextUp() {
    return this.clock.now >= this.outageUntil;
  }

  broken(error) {
    this.errors.push(`${error?.stack ?? error}`);
  }

  /** One turn of a model: `attempt` is the piece of mail it worked on, or null for reading and handing out. */
  spend(kind, { tokens, model, usage, attempt, host }) {
    this.tokens[kind] += tokens;
    const usd = this.code.ledger.usageCost(model, usage).costUsd;
    if (!(usd > 0)) this.broken(new Error(`the runner's price list has no price for ${model}`));
    this.turns.push({ kind, model, usd, attempt });
    host.spent[host.day] = (host.spent[host.day] ?? 0) + usd;
  }

  /** Counts the helpers started past their bot's daily limit, so a system that forgot the limit doesn't just look quicker. */
  helperStarted(host) {
    const { mail } = host.bot;
    if (host.overLimit) this.pastLimit[mail] = (this.pastLimit[mail] ?? 0) + 1;
  }

  conversationOf(host, id) {
    const key = `${host.bot.mail} ${id}`;
    if (!this.conversations.has(key)) this.conversations.set(key, { asks: new Set(), projects: new Set(), minutes: 0 });
    return this.conversations.get(key);
  }

  /** What reached a running box, so a scenario can check a kind of item arrived (a `signal`, say). */
  sawItem(host, text, door) {
    try {
      const item = JSON.parse(text);
      this.items.push({ ...item, bot: host.bot.mail, door, minute: this.minute() });
      if (item.type === "signal") this.heard(host, item.signal);
    } catch {
      this.broken(new Error("an item that is not JSON reached a box"));
    }
  }

  /** A bot was told that one of its threads went wrong. */
  heard(host, signal) {
    if (["quiet", "failed", "exited"].includes(signal)) for (const stall of this.stalls) if (stall.host === host) stall.noticed(`signal ${signal}`);
  }

  /** The box's thread list where the runner writes one (`threads.json`), or null. */
  threadsOf(mail) {
    try {
      return JSON.parse(this.host(mail).box.text("threads.json")).threads;
    } catch {
      return null;
    }
  }

  // ── The two service bindings ──

  async runnerDoor(url, init) {
    await this.clock.sleep(200);
    const answer = await this.code.worker.default.fetch(new Request(url, init), {
      BOT_RUNNER_DO: { idFromName: (name) => name, get: (name) => {
        const host = this.host(name.slice(WORKSPACE.length + 1));
        return { deliver: (ask) => host.ask("deliver", ask), status: () => host.ask("status") };
      } },
    }, { waitUntil() {} });
    return answer;
  }

  async gatewayDoor(request) {
    await this.clock.sleep(700);
    if (!this.contextUp()) throw new Error("Context is unreachable");
    return this.context.door(request);
  }

  // ── Trouble ──

  /** Something goes wrong for `bot` `minute` minutes in; `takeFault` hands the ones a stand-in acts out. */
  fault(minute, kind, bot = null, minutes = 0) {
    const fault = { minute, kind, bot, minutes, taken: false };
    this.faults.push(fault);
    this.clock.at(this.start + minute * MINUTE, () => this.#happen(fault));
  }

  #happen(fault) {
    const host = fault.bot ? this.host(fault.bot) : null;
    const until = this.clock.now + fault.minutes * MINUTE;
    const now = {
      offline: () => {
        // Mid-task: it waits for the bot to be at work.
        if (host.box?.main || host.box?.helpers().length) host.crash();
        else return false;
      },
      memory: () => {
        const [biggest] = host.box?.helpers() ?? [];
        if (!biggest && !host.box?.main) return false;
        if (biggest) biggest.die("SIGKILL");
        else host.box.main.kill(137);
      },
      limit: () => {
        const { daily_limit: usual } = host.card;
        // Under what one run costs, whichever model it runs on.
        host.card = { ...host.card, daily_limit: "0.05" };
        // Its person raises it again after a while.
        if (fault.minutes > 0) this.clock.at(until, () => { host.card = { ...host.card, daily_limit: usual }; });
      },
      provider: () => { host.limitedUntil = until; },
      slow: () => { this.slowUntil = until; },
      outage: () => { this.outageUntil = until; },
      restart: () => host.restart(),
      deploy: () => {
        // A new image: the box goes, and the home that came with the old one.
        host.image = `simulated@sha256:${this.minute()}`;
        host.crash();
        rmSync(host.home, { recursive: true, force: true });
        mkdirSync(host.home);
        host.restart();
      },
      rename: () => { host.cardPath = `bots/${host.bot.owner.slice(1)}/${host.bot.mail}-renamed/about.md`; },
      "no-start": () => { host.brokenStarts = 2; },
      hang: () => { fault.ready = true; },
      message: () => { fault.ready = true; },
      "hang-main": () => { fault.ready = true; },
      duplicate: () => { fault.ready = true; },
    }[fault.kind];
    if (!now) throw new Error(`unknown trouble "${fault.kind}"`);
    if (now() === false && this.minute() < fault.minute + 60) this.clock.after(MINUTE / 2, () => this.#happen(fault));
  }

  takeFault(kind, host) {
    const fault = this.faults.find((each) => each.kind === kind && each.ready && !each.taken && each.bot === host?.bot.mail);
    if (fault) fault.taken = true;
    return Boolean(fault);
  }

  /** A process went silent and will never end by itself. */
  stalled(host, what) {
    const stall = { host, bot: host.bot.mail, what, at: this.clock.now, noticedAt: null, how: null };
    stall.noticed = (how) => {
      if (stall.noticedAt === null) Object.assign(stall, { noticedAt: this.clock.now, how });
    };
    this.stalls.push(stall);
    return stall;
  }

  // ── Watching ──

  #watch() {
    const look = () => {
      for (const host of this.hosts) {
        const helpers = host.box?.helpers().length ?? 0;
        const waiting = [...this.context.threads.values()].filter((thread) => thread.open && thread.to === host.bot.mail && thread.kind === "work" && ![...thread.workers].some((worker) => !worker.scope.ended)).length;
        const moving = host.box?.helpers().filter((child) => !child.silent).length ?? 0;
        const on = (host.box?.helpers() ?? []).map((child) => child.project).filter(Boolean);
        this.samples.push({ together: on.length - new Set(on).size, minute: this.minute(), stopped: host.state === "paused" || host.health?.ok === false, bot: host.bot.mail, helpers, waiting, slots: host.bot.helpers, box: host.box?.instance ?? null, moving });
        host.system?.look();
        this.#watchStop(host);
      }
      this.clock.after(MINUTE, look);
    };
    this.clock.after(MINUTE, look);
  }

  /** A bot that stopped starting runs (paused at its limit, or unhealthy) while something waits is a stop its person should hear of. */
  #watchStop(host) {
    const { health } = host;
    const why = host.state === "paused" ? "paused at its daily limit" : health?.ok === false ? health.why : null;
    const last = this.stops.findLast((stop) => stop.host === host && stop.endedAt === null);
    if (why && last?.why !== why) {
      if (last) last.endedAt = this.clock.now;
      // A person's urgent line runs even past the limit; the pause it interrupts is still the same pause.
      const same = this.stops.findLast((stop) => stop.host === host && stop.why === why && this.clock.now - stop.endedAt < 60 * MINUTE);
      if (same) same.endedAt = null;
      else this.stops.push({ host, bot: host.bot.mail, why, at: this.clock.now, endedAt: null });
    } else if (!why && last) last.endedAt = this.clock.now;
  }

  async run(minutes) {
    const { log } = console;
    console.log = (line) => {
      try {
        const host = this.hosts.find((each) => each.scope === currentScope());
        this.logs.push({ minute: this.minute(), bot: host?.bot.mail, ...JSON.parse(line) });
      } catch { /* not one of the runner's own lines */ }
    };
    try {
      await this.clock.run(this.start + minutes * MINUTE);
    } finally {
      console.log = log;
      for (const host of this.hosts) {
        host.scope.end();
        host.system?.end();
        host.crash();
        rmSync(host.home, { recursive: true, force: true });
      }
    }
    return this;
  }
}
