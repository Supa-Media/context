/**
 * A bot's container, simulated: the box Cloudflare starts for a run, driven by the same commands the real one gets.
 *
 * Real here: the work list command (`work.mjs`), the helper supervisor (`helperPool.mjs`) and the reply slot
 * (`humanReply.mjs`), each reading and writing a real folder. Played: the model programs they start (`bots.mjs`) and
 * the shell around them. `launch` follows `runCommand` and the adapter's `command` in the runner; the small file
 * scripts (poll, inbox, leftovers) have fast copies below, and `exact` runs the real shell for them instead, which is
 * how `test/sim.test.mjs` proves the copies right. A script this file does not know always runs for real.
 */
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { workScript } from "../src/workSignal.js";
import { Scope, currentScope, onKill, runIn } from "./clock.mjs";

const RUN_DIR = "/tmp/botrun";
const REAL_ENV = { ...process.env };
const SCRATCH = existsSync("/dev/shm") ? "/dev/shm" : tmpdir();
const MIB = { "standard-1": 4096, "standard-2": 6144, "standard-3": 8192, "standard-4": 12288 };
const SLOTS = { 4096: 1, 6144: 1, 8192: 2, 12288: 4 };
const [RESERVE, LIGHT, HEAVY] = [1024, 512, 1536];

const processes = new Map();
let pids = 0;
onKill((pid) => {
  const child = processes.get(pid);
  child?.die("SIGKILL");
  return child !== undefined;
});

/** A process in a box, with the parts of Node's ChildProcess the box's own files use. */
class Child extends EventEmitter {
  constructor(box, env, play) {
    super();
    // Not a whole number, so the supervisor's memory sampler never looks for it in this machine's /proc.
    this.pid = 1_000_000_000 + (pids += 1) + 0.5;
    this.box = box;
    this.scope = new Scope({ parent: box.scope, box, env });
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    const input = [];
    this.stdin = new Writable({
      write: (chunk, _encoding, done) => {
        input.push(chunk);
        done();
      },
      final: (done) => {
        done();
        void runIn(this.scope, () => play(this, Buffer.concat(input).toString("utf8")))
          .then((code) => this.exit(code ?? 0))
          .catch((error) => (this.scope.alive ? box.world.broken(error) : null));
      },
    });
    processes.set(this.pid, this);
    queueMicrotask(() => this.emit("spawn"));
  }

  /** One line of the program's JSON output. */
  say(event) {
    if (!this.scope.alive) return;
    this.box.noteThread(this);
    this.stdout.write(`${JSON.stringify(event)}\n`);
  }

  exit(code, signal = null) {
    if (this.scope.ended) return;
    this.scope.end();
    this.box.noteThread(this, code === 0 ? "done" : "failed");
    processes.delete(this.pid);
    this.stdout.once("end", () => {
      this.emit("close", code, signal);
      this.box.touch();
    });
    this.emit("exit", code, signal);
    this.stdout.end();
    this.stderr.end();
  }

  die(signal) {
    this.onDie?.(signal);
    this.exit(null, signal);
  }

  kill(signal) {
    this.die(signal);
    return true;
  }
}

/** One started container, from `start` to its end. */
export class Box {
  constructor(world, host, instance) {
    Object.assign(this, { world, host, bot: host.bot, instance: instance ?? "standard-1", mib: MIB[instance] ?? 4096, code: world.code });
    this.scope = new Scope({ box: this });
    this.dir = join(mkdtempSync(join(SCRATCH, "runner-sim-")), "run");
    this.bootedAt = world.clock.now + world.random.whole(3000, 9000);
    this.children = new Set();
    /** The processes that hold a heavy slot and that wait for one. */
    this.slots = { held: new Set(), waiting: new Set() };
    this.lock = Promise.resolve();
    this.main = null;
    this.slot = null;
  }

  path(name) {
    return join(this.dir, name);
  }

  touch() {
    this.world.clock.touch(this);
  }

  end() {
    if (this.scope.ended) return;
    for (const child of this.children) processes.delete(child.pid);
    this.main?.onDie?.();
    this.scope.end();
    rmSync(join(this.dir, ".."), { recursive: true, force: true });
  }

  // ── What the supervisor and the reply slot start ──

  spawn(program, args, { env } = {}) {
    const kind = program === this.path("work") ? "work" : args.includes("--strict-mcp-config") ? "wake" : /--max-turns 8\b/.test(args.at(-1)) ? "reply" : "helper";
    const child = new Child(this, env, (each, input) => (kind === "work" ? this.#workProgram(each, args) : this.world.play[kind](this, each, input)));
    child.kind = kind;
    this.children.add(child);
    child.once("exit", () => this.children.delete(child));
    return child;
  }

  /** Keeps `threads.json` for a coordinator's helpers, in the shape the pool will write (SUPA-325 build notes). */
  noteThread(child, state = "working") {
    if (child.kind !== "helper" || this.code.poolWritesThreads || this.host.card?.coordinator !== "on" || this.scope.ended) return;
    const now = this.world.clock.now;
    this.threads ??= new Map();
    const thread = this.threads.get(child) ?? { id: `t-${this.threads.size + 1}`, name: "Scripted work", task: null, model: null, pr: null, startedAt: now };
    this.threads.set(child, { ...thread, state, lastProgressAt: now, ...(state === "working" ? {} : { endedAt: now }) });
    writeFileSync(this.path("threads.json"), JSON.stringify({ threads: [...this.threads.values()] }));
  }

  /** `/tmp/botrun/work ...` as a program of its own, as the coordinator's loop starts it: its answer on stdout. */
  async #workProgram(child, args) {
    const answer = await this.work(...args);
    if (answer?.error) return 1;
    child.stdout.write(`${typeof answer === "string" ? answer : JSON.stringify(answer)}\n`);
    return 0;
  }

  helpers() {
    return [...this.children].filter((child) => child.kind === "helper" && !child.scope.ended);
  }

  // ── Messages between helpers (`threadMessages.mjs`), once the checkout has them ──

  canMessage() {
    return this.code.threadMessages !== null;
  }

  takeNudges(group) {
    return this.code.helperMessages.takeNudges(this.dir, group);
  }

  otherThreads(group) {
    return [...this.code.threadMessages.otherThreads(this.dir, `t-${group}`).matchAll(/^(t-\d+) /gm)].map(([, id]) => id);
  }

  sendMessage(group, to, words) {
    this.code.threadMessages.sendMessage(this.dir, `t-${group}`, to, words, this.world.clock.now);
  }

  // ── The heavy slots (`heavy-lock.sh`) ──

  /** How many hold a slot and wait for one. A process that ended counts for neither: the kernel drops its lock. */
  get heavy() {
    const living = (scopes) => [...scopes].filter((scope) => scope.alive).length;
    return { held: living(this.slots.held), waiting: living(this.slots.waiting) };
  }

  fit(slots) {
    return Math.max(0, Math.floor((this.mib - RESERVE - HEAVY * slots) / LIGHT) - 1);
  }

  /** The lock script's `--status` answer, from this box's own counts. */
  lockStatus() {
    const { held, waiting } = this.heavy;
    const counted = waiting > 0 && held === 0 ? 1 : held;
    const helpers = this.helpers().length;
    const words = { classes: 1, label: `Simulated-${this.mib / 1024}`, box_mib: this.mib, vcpu: 2, mem_mib: this.mib, free_mib: 0, free_known: 0, light: helpers + 1, helpers, held, slots: SLOTS[this.mib], waiters: waiting, counted_slots: counted, fit: this.fit(counted) };
    return Object.entries(words).map(([name, value]) => `${name}=${value}`).join("\n");
  }

  /** Runs `work` holding a heavy slot, waiting for one as the lock script does. */
  async withHeavySlot(work) {
    const { clock } = this.world;
    const [scope, { held, waiting }] = [currentScope(), this.slots];
    waiting.add(scope);
    const room = () => this.heavy.held < SLOTS[this.mib] && RESERVE + LIGHT * (this.helpers().length + 1) + HEAVY * (this.heavy.held + 1) <= this.mib;
    while (!room()) await clock.sleep(5000);
    waiting.delete(scope);
    held.add(scope);
    try {
      return await work();
    } finally {
      held.delete(scope);
    }
  }

  // ── The run's own process tree (`runCommand` in scripts.js, `withPool` in harnesses.js) ──

  /** `/tmp/botrun/work ...` as the model runs it: the real command, under its lock, with its corrective words. */
  async work(...args) {
    const { work, orient, correctiveHint, inboxCode } = this.code.work;
    const bounds = ["end", "refresh"].includes(args[0]) ? Date.now() + 90_000 : Infinity;
    const run = async () => {
      await this.world.clock.sleep(400);
      try {
        const call = (fields) => orient("https://context.invalid/mcp", process.env.INBOX_BOT, fields, this.world.context.orient(this.host.bot.mail), bounds);
        const answer = await work(this.dir, call, args);
        this.touch();
        this.world.trace?.(this.host, `work ${args[0]}`, answer);
        return answer;
      } catch (error) {
        this.world.trace?.(this.host, `work ${args[0]}`, error.message);
        if (["start", "end"].includes(args[0])) writeFileSync(this.path("inbox-error"), inboxCode(error));
        return { error: error?.message ?? "failed", hint: correctiveHint(error) };
      }
    };
    // A command of its own: it finishes, and lets go of its lock, even when the session that called it is killed.
    const own = () => runIn(this.run, run);
    if (["wait", "snapshot"].includes(args[0])) return own();
    const turn = this.lock.then(own);
    this.lock = turn.catch(() => null);
    return turn;
  }

  launch(env) {
    this.threads = undefined;
    // A kept box runs one run after another: nothing of the last one, its 2-hour stop included, reaches this one.
    this.run?.end();
    rmSync(this.dir, { recursive: true, force: true });
    for (const folder of ["inbox", "taken"]) mkdirSync(this.path(folder), { recursive: true });
    String(env.ITEMS ?? "").split("\n").filter(Boolean).forEach((line, i) => writeFileSync(this.path(`inbox/0-${i + 1}.json`), line));
    writeFileSync(this.path("mcp.json"), env.MCP_CONFIG);
    writeFileSync(this.path("prompt.txt"), env.PROMPT ?? "");
    if (env.UNIFIED_INBOX === "1") writeFileSync(this.path("continue"), "");
    this.run = new Scope({ parent: this.scope, box: this, env: { ...env, HOME: this.host.home, ...(env.HELPER_WORKTREE_BASE ? { HELPER_WORKTREE_BASE: join(this.host.home, "work") } : {}), ...(env.COORDINATOR_HOME ? { COORDINATOR_HOME: join(this.host.home, ".coordinator") } : {}) } });
    this.host.runs += 1;
    void runIn(this.run, () => this.#runScript(env)).catch((error) => (this.scope.alive ? this.world.broken(error) : null));
  }

  async #runScript(env) {
    const status = await this.work("start");
    let code = 0;
    if (status === "pending") {
      for (const mark of ["preparing", "launched"]) writeFileSync(this.path(mark), "");
      // PREPARE writes `repos-ready` after the clones, before setup and its final `prepare` marker (scripts.js).
      const prepared = this.world.clock.sleep(this.world.random.between(10, 40) * 1000).then(() => {
        writeFileSync(this.path("repos-ready"), "");
        writeFileSync(this.path("prepare"), "ok");
      });
      code = await this.#harness(env);
      await prepared;
      const ended = await Promise.race([this.work("end"), this.world.clock.sleep(105_000).then(() => ({ error: "timeout" }))]);
      if (ended?.error) {
        writeFileSync(this.path("continue"), "");
        writeFileSync(this.path("inbox-stage"), "end");
        if (ended.error === "timeout") writeFileSync(this.path("inbox-error"), "timeout");
        if (code === 0) code = 75;
      }
    } else if (status === "idle") writeFileSync(this.path("prepare"), "idle");
    else {
      writeFileSync(this.path("inbox-stage"), "start");
      code = 75;
    }
    writeFileSync(this.path("clean"), "");
    writeFileSync(this.path("exit"), `${code}\n`);
  }

  async #harness(env) {
    const { helperPool, humanReply, harnesses, ledger, plan } = this.code;
    const seconds = ledger.RUN_SECONDS;
    const adapter = harnesses.harnessOf(env.HELPER_HARNESS);
    const glue = adapter.command(seconds);
    this.run.env.POOL_DEADLINE_MS = String(Date.now() + (seconds - harnesses.helperStopLead(seconds)) * 1000);
    // No helper notes (null): they are written to Context over the network, which nothing here may reach.
    const pool = helperPool
      .supervise(this.dir, this.code.work.dispatchedGroups, adapter.helper, this.code.work.helperLimit(), null)
      .then(() => 0, () => 1);
    const command = plan?.humanReplyCommandOf(env.HELPER_HARNESS) ?? null;
    const slot = command && env.HUMAN_REPLY_SLOT === "1" && env.COORDINATOR !== "1" ? this.#replySlot(humanReply, env.HELPER_HARNESS, command) : null;
    const stopSlot = async () => {
      if (slot === null) return;
      writeFileSync(this.path("human-slot.stop"), "");
      this.touch();
      await Promise.race([slot, this.world.clock.sleep(plan.STOP_WAIT_SECONDS * 1000)]);
      this.slot = null;
    };
    let code = await this.#mainSession(env, seconds);
    writeFileSync(this.path("out-ended"), "");
    // The order the runner's own shell says: whether the reply slot outlives the main session (SUPA-309) or stops first.
    const slotFirst = glue.includes(plan?.HUMAN_STOP ?? "\0") && glue.indexOf(plan.HUMAN_STOP) < glue.indexOf('wait "$pool"');
    if (slotFirst && glue.indexOf(plan.HUMAN_STOP) < glue.indexOf("model-exit")) await stopSlot();
    writeFileSync(this.path("model-exit"), `${code}\n`);
    this.touch();
    if (slotFirst) await stopSlot();
    if ((await pool) !== 0) {
      for (const mark of ["pool-failed", "continue"]) writeFileSync(this.path(mark), "");
      if (code === 0) code = 75;
    }
    if (!slotFirst) await stopSlot();
    return code;
  }

  #replySlot(humanReply, harness, command) {
    const at = (name) => this.path(name);
    this.slot = new Scope({ parent: this.run, box: this });
    return runIn(this.slot, () =>
      humanReply.runHumanReplyDaemon({
        harness, command, runDir: this.dir,
        dirs: { inbox: at("human-inbox"), active: at("human-active"), done: at("human-done"), mainInbox: at("inbox") },
        readyPath: at("human-slot.ready"), stopPath: at("human-slot.stop"), statsPath: at("human-stats.json"),
      }),
    );
  }

  /** The model's own turn, stopped at the run's limit as `timeout` does. */
  #mainSession(env, seconds) {
    const scope = new Scope({ parent: this.run, box: this });
    return new Promise((resolve) => {
      const done = (code) => {
        if (this.main === null) return;
        this.main = null;
        scope.end();
        resolve(code);
      };
      const out = (event) => {
        if (scope.alive) appendFileSync(this.path("out.jsonl"), `${JSON.stringify(event)}\n`);
      };
      this.main = { scope, startedAt: Date.now(), kill: (code) => { this.main?.onDie?.(); runIn(this.run, () => done(code)); } };
      this.world.clock.after(seconds * 1000, () => this.main?.kill(124));
      void runIn(scope, () => (env.COORDINATOR === "1" ? this.#coordinator() : this.world.play.main(this, { say: out, env })))
        .then((code) => runIn(this.run, () => done(code)))
        .catch((error) => (scope.alive ? this.world.broken(error) : null));
    });
  }

  /** A coordinator's main process (`coordinator.mjs`): the runner's real loop, with each wake's turn played. */
  async #coordinator() {
    let child = null;
    this.main.onDie = () => child?.die("SIGKILL");
    const { failed } = await this.code.coordinator.coordinate({
      readNote: async () => "",
      dir: this.dir, env: this.run.env, lib: this.dir,
      emit: (text) => appendFileSync(this.path("out.jsonl"), text),
      onChild: (next) => { child = next; },
    });
    return failed ? 1 : 0;
  }

  // ── Commands from the Durable Object ──

  async exec(argv, options = {}) {
    const { clock, exact } = this.world;
    if (this.bootedAt > clock.now) await clock.sleep(this.bootedAt - clock.now);
    await clock.sleep(150);
    if (this.scope.ended) throw new Error("the container is not running");
    if (argv[1]?.endsWith("/threadRecords.mjs")) return this.#threadCopy(argv[2], options);
    const [stdout, code] = this.#answer(argv, options, exact);
    return { exitCode: Promise.resolve(code), output: async () => ({ stdout: Buffer.from(stdout), exitCode: code }) };
  }

  /** The runner's copy of a coordinator's old threads going out and in (`threadKeeper.js`), by the box's own code. */
  async #threadCopy(command, { env, stdin }) {
    const { pack, have, unpackLine } = this.code.threadRecords;
    const home = { HOME: this.host.home, COORDINATOR_HOME: join(this.host.home, ".coordinator") };
    const out = [];
    if (command === "pack") pack(home, JSON.parse(env.KNOWN), (line) => out.push(line));
    else if (command === "have") out.push(JSON.stringify(have(home)));
    else for (const line of (await new Response(stdin).text()).split("\n").filter(Boolean)) unpackLine(home, line);
    return { exitCode: Promise.resolve(0), output: async () => ({ stdout: Buffer.from(out.join("\n")), exitCode: 0 }) };
  }

  #answer(argv, options, exact) {
    const kind = this.code.commands.get(argv[2]) ?? null;
    // The box is this checkout's own image, so it has the coordinator's loop (`hasLoop`), wherever this machine keeps it.
    if (argv[0] === "test" && argv[2] === "/usr/local/lib/coordinator.mjs") return ["", 0];
    if (argv[0] === "true" || kind === "trust" || kind === "transcript") return ["", 0];
    if (kind === "launch") {
      this.launch(options.env);
      return ["", 0];
    }
    if (kind === "inbox" || kind === "humanInbox") this.world.sawItem(this.host, options.env.ITEM, kind);
    // Warm boxes and the sweep act on this whole machine (every process, all of /tmp), so they are never run for real.
    if (argv[3] === "warm") return this.#warm(argv);
    if (kind === "sweep") {
      if (!existsSync(this.path("clean"))) return ["", 3];
      rmSync(this.dir, { recursive: true, force: true });
      return ["", 0];
    }
    // Kills every process the bot's user has: the run's are already gone when a box is parked.
    if (argv[2]?.startsWith("mine()")) return ["", 0];
    if (kind === "pulls") return this.pulls(options.env);
    if (kind === "burst" && exact) this.burst(options.env);
    if (!exact && kind !== null) return this[kind](options.env ?? {});
    if (!exact && argv[0] === "head" && argv[1] === "-c" && argv.length === 4) return this.#head(Number(argv[2]), argv[3].replaceAll(RUN_DIR, this.dir));
    return this.#shell(argv, options);
  }

  #shell(argv, options) {
    try {
      const [program, ...args] = argv.map((each) => each.replaceAll(RUN_DIR, this.dir));
      // Nothing here may reach a network: a script the simulator doesn't know that would is a mistake to fix.
      if (args.some((each) => /https?:\/\//.test(each))) throw new Error(`a box command would use the network: ${args.join(" ").slice(0, 120)}`);
      const stdout = execFileSync(program, args, { env: { ...options.env, PATH: REAL_ENV.PATH }, stdio: ["ignore", "pipe", "ignore"] });
      this.touch();
      return [stdout, 0];
    } catch (error) {
      if (error.status === undefined) this.world.broken(error);
      return [error.stdout ?? "", error.status ?? 1];
    }
  }

  #warm(argv) {
    if (argv[2].startsWith("umask")) this.marker = argv[4];
    return ["", argv[2].startsWith("[") && this.marker !== argv[4] ? 1 : 0];
  }

  /** What GitHub says of a thread's pull requests (`signals.js` `pullsCommand`): the scenario's own answers. */
  pulls({ PULLS }) {
    return [JSON.stringify({ rows: PULLS.split("\n").map((pull) => this.world.pulls.get(pull)).filter(Boolean), limit: null }), 0];
  }

  // ── Fast copies of the small file scripts in scripts.js; `exact` runs the originals ──

  /** `head -c`, asked for on most polls: a process each time was a sixth of a simulated day. */
  #head(bytes, path) {
    if (!existsSync(path)) return ["", 1];
    this.touch();
    return [readFileSync(path).subarray(0, bytes), 0];
  }

  #drop(folder, item) {
    mkdirSync(this.path(folder), { recursive: true });
    const name = this.path(`${folder}/${Date.now()}-${String((this.dropped = (this.dropped ?? 0) + 1)).padStart(6, "0")}`);
    writeFileSync(`${name}.tmp`, item);
    renameSync(`${name}.tmp`, `${name}.json`);
    this.touch();
    return ["", 0];
  }

  inbox({ ITEM }) {
    return this.#drop("inbox", ITEM);
  }

  humanInbox({ ITEM }) {
    if (existsSync(this.path("human-slot.stop")) || !existsSync(this.path("human-slot.ready")) || !this.slot?.alive) return ["", 1];
    return this.#drop("human-inbox", ITEM);
  }

  text(name) {
    try {
      return readFileSync(this.path(name), "utf8");
    } catch {
      return "";
    }
  }

  poll() {
    let answer = this.text("exit");
    if (answer === "" && !existsSync(this.path("exit"))) answer = this.text("prepare") !== "" || existsSync(this.path("launched")) ? "executing\n" : existsSync(this.path("preparing")) ? "preparing\n" : "";
    const stats = this.text("helper-stats.json");
    if (stats) answer += `\nhelpers ${stats.slice(0, 262144)}`;
    if (existsSync(this.path("out.jsonl"))) {
      const { size, mtimeMs } = statSync(this.path("out.jsonl"));
      answer += `\nprobe ${size} ${Math.floor(mtimeMs / 1000)} 0`;
    }
    new Function("require", "console", workScript(this.dir))(createRequire(import.meta.url), { log: (line) => (answer += `${line}\n`) });
    return [answer, 0];
  }

  leftover() {
    const lines = [];
    const all = (folder) => (existsSync(this.path(folder)) ? readdirSync(this.path(folder)).filter((name) => name.endsWith(".json")).sort().map((name) => this.text(`${folder}/${name}`)) : []);
    for (const folder of ["inbox", "human-inbox", "human-active"]) lines.push(...all(folder));
    lines.push(...all("steers").filter((line) => !line.includes('"carried":true')));
    if (existsSync(this.path("continue"))) lines.push('{"type":"continuation","unified":"1"}');
    const owed = this.text("owed");
    if (owed) lines.push(owed);
    if (existsSync(this.path("cutoff"))) lines.push('{"type":"cutoff","unified":"1"}');
    return [`${lines.join("\n")}\n`, 0];
  }

  /** Coordinator signals: `readCommand` and `burstCommand` in `signals.js`. */
  readThreads() {
    const read = (name) => { try { return JSON.parse(this.text(name)); } catch { return null; } };
    const threads = read("threads.json")?.threads;
    const rows = Array.isArray(threads) ? threads.map(({ id, state, pr, startedAt, lastProgressAt, endedAt }) => ({ id, state, pr, startedAt, lastProgressAt, endedAt })) : null;
    return [`${JSON.stringify({ threads: rows, usage: read("helper-stats.json")?.usage ?? null })}\n`, 0];
  }

  burst({ ITEMS }) {
    for (const line of ITEMS.split("\n").filter(Boolean)) {
      this.world.sawItem(this.host, line, "burst");
      if (!this.world.exact) this.#drop("inbox", line);
    }
    return ["", 0];
  }

  prepare() {
    return [this.text("prepare"), 0];
  }

  result() {
    const read = (name) => this.text(name).trim();
    const events = read("out.jsonl").split("\n").map((line) => { try { return JSON.parse(line); } catch { return null; } });
    const final = events.filter((event) => event?.type === "result").pop() ?? {};
    let stats = {};
    try { stats = JSON.parse(read("helper-stats.json")); } catch { /* no helpers */ }
    const usage = { ...this.code.streamUsage(final, events) };
    for (const key of ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]) if (stats.usage?.[key] > 0) usage[key] = (Number(usage[key]) || 0) + stats.usage[key];
    const exit = read("model-exit");
    return [JSON.stringify({
      poolFailed: existsSync(this.path("pool-failed")) || undefined, modelExit: exit === "" ? undefined : Number(exit),
      inboxStage: read("inbox-stage") || undefined, inboxCode: read("inbox-error") || undefined,
      usage: Object.keys(usage).length ? usage : null, helpers: stats.started !== undefined ? [stats.started, stats.peak, stats.failed] : undefined,
      helpersAllFailed: stats.allFailed === true || undefined, limited: /\bhit your (session |weekly )?limit\b/i.test(final.result ?? "") || undefined,
      subtype: final.subtype ?? null, is_error: final.is_error === true, num_turns: final.num_turns ?? null,
    }), 0];
  }
}
