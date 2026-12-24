/**
 * A bot run by an orchestrator that lives outside its box, in the runner's place (SUPA-367): `pnpm sim --orchestrator
 * <file>`. The file is the orchestrator's own, in any repository, and Node must be able to load it. It exports by default
 *
 *   { name, Bot, workflows: { HELPER_RUN: class extends WorkflowEntrypoint } }
 *
 * `Bot` is Durable Object shaped, `new Bot(ctx, env)` with `ctx.storage` and alarms, one for each bot:
 *
 *   deliver(ask)      what the gateway tells the runner today (`src/asks.js`): somebody wrote, or work was left
 *   status()          `{ state: idle | waiting | running | paused, spentUsd, raisedUsd, health: { ok, why } }`
 *   workList()        `{ threads: [{ id: "t-3", state, ... }] }`
 *   nodeEvent(event)  a helper `ended`, or one sent a `message` to another thread; told again until it answers
 *   alarm()           optional
 *
 * `env` is everything it may use:
 *
 *   HELPER_RUN, ...   a Workflows binding for each class in `workflows` (`workflows.mjs`)
 *   BOT               the bot's own object, for its Workflows
 *   NODES             the node runner on the bot's cloud box: start, message, cancel, status (`nodes.mjs`)
 *   MODEL             `turn(...)`: one turn of the main chat, played (below)
 *   CONTEXT           `orient(fields)`, the call the box's work command makes, and `card()`
 *   GATEWAY           the runner's gate, `/runner/start` with its limit check and notice among it (`gate.js`)
 *   VARS              `--var NAME=value`
 *
 * The day, its trouble, the mail, the scripted decisions, the prices and the score are the ones the runner gets. What
 * its code throws is reported as a flaw, never hidden.
 */
import { existsSync, readFileSync } from "node:fs";
import { Scope, currentScope, runIn } from "./clock.mjs";
import { conversationFile, nodesOf } from "./nodes.mjs";
import { Workflows, living } from "./workflows.mjs";

/** The model every user gets, which answers when a bot's own plan can't. */
export const BACKUP_MODEL = "claude-sonnet-5-5";
const TURN_MS = 180_000;
const [CALL_MS, STATUS_MS] = [30, 5];
const METHODS = ["deliver", "status", "workList", "nodeEvent"];

/** The orchestrator a file exports, or an error that says what it lacks. */
export function orchestratorOf(module) {
  const { name, Bot, workflows = {} } = module?.default ?? {};
  const missing = typeof Bot !== "function" ? ["Bot"] : METHODS.filter((method) => typeof Bot.prototype[method] !== "function").map((method) => `Bot.${method}()`);
  if (missing.length) throw new Error(`the orchestrator's default export has no ${missing.join(", ")}`);
  return { name: String(name ?? "orchestrator"), Bot, workflows };
}

export class Orchestrated {
  constructor(host, orchestrator) {
    const { world } = host;
    Object.assign(this, { host, world, orchestrator, said: { state: "idle" }, list: [], kept: new Map() });
    this.flows = new Workflows({ clock: world.clock, envFor: (scope) => this.#env(scope), failed: (what, error) => this.#flaw(what, error) });
    this.bindings = Object.fromEntries(Object.entries(orchestrator.workflows).map(([name, Class]) => [name, this.flows.binding(name, Class)]));
    this.nodes = nodesOf(host);
  }

  /** A new life of the object, and of every Workflow still going. */
  wake(ctx) {
    this.flows.restart();
    const { scope } = this.host;
    return runIn(scope, () => new this.orchestrator.Bot(ctx, this.#env(scope)));
  }

  end() {
    this.flows.end();
  }

  #flaw(what, error) {
    this.world.flaws.push(`${this.host.bot.mail}: ${what}: ${error?.stack ?? error}`);
  }

  /** `work`, one of the object's own methods, with what it throws written down before the caller hears of it. */
  async guarded(method, work) {
    try {
      return await work();
    } catch (error) {
      this.#flaw(method, error);
      throw error;
    }
  }

  /** A call to the bot's object from outside it. An object that restarts meanwhile never answers. */
  async call(method, ...args) {
    const { host, world } = this;
    await world.clock.sleep(method === "status" ? STATUS_MS : CALL_MS);
    const { scope, object } = host;
    return this.guarded(method, async () => structuredClone(await runIn(scope, () => object[method](...structuredClone(args)))));
  }

  /** What the bot says of itself, asked every minute. */
  look() {
    runIn(this.host.scope, () => {
      void this.call("status").then((said) => { this.said = said ?? {}; }, () => {});
      void this.call("workList").then((list) => { this.list = list?.threads ?? []; }, () => {});
    });
  }

  threads() {
    return this.list;
  }

  /** Keeps a copy of a conversation outside the box and names it, or null when there is none. */
  keep(session) {
    const file = conversationFile(this.host, session);
    if (!existsSync(file)) return null;
    const name = `copy-${session}`;
    this.kept.set(name, readFileSync(file, "utf8"));
    return name;
  }

  #env(scope) {
    const { host, world } = this;
    const guarded = (object) => Object.fromEntries(Object.entries(object).map(([name, work]) => [name, living(scope, work)]));
    const handle = (instance) => ({ id: instance.id, ...guarded(Object.fromEntries(Object.entries(instance).filter(([name]) => name !== "id"))) });
    const binding = ({ create, createBatch, get }) => ({
      create: living(scope, async (options) => handle(await create(options))), get: living(scope, async (id) => handle(await get(id))),
      createBatch: living(scope, async (batch) => (await createBatch(batch)).map(handle)),
    });
    return {
      ...Object.fromEntries(Object.entries(this.bindings).map(([name, each]) => [name, binding(each)])),
      BOT: new Proxy({}, { get: (_target, method) => (typeof method === "string" && method !== "then" ? living(scope, (...args) => this.call(method, ...args)) : undefined) }),
      NODES: guarded(this.nodes),
      MODEL: guarded({ turn: (options, callTool) => this.#turn(options, callTool) }),
      CONTEXT: guarded({ orient: (fields) => this.#orient(fields), card: () => this.#card() }),
      GATEWAY: guarded({ fetch: (request) => world.gatewayDoor(request) }),
      VARS: { ...world.switches },
    };
  }

  #orient(fields) {
    const { host, world } = this;
    return world.code.work.orient("https://context.invalid/mcp", host.bot.mail, fields, world.context.orient(host.bot.mail));
  }

  async #card() {
    const { clock } = this.world;
    await clock.sleep(CALL_MS);
    if (!this.world.contextUp()) throw new Error("Context is unreachable");
    return { path: this.host.cardPath, props: structuredClone(this.host.card) };
  }

  /**
   * One turn of the main chat: the same script a box coordinator's wake follows (`bots.mjs`), through `callTool(name,
   * args)`, which answers `{ ok, text }`. `snapshot` is `work snapshot`'s shape: `people` and `work` rows with their
   * `key` and `thread`, `threads` with `id`, `state` and `ended`, and `free`. `signals` are `{ signal, thread }` and
   * `messages` the ones between threads. `backup` runs it on the model every user gets instead of the bot's own plan.
   */
  async #turn({ snapshot, signals = [], messages = [], backup = false, model = null, timeoutMs = TURN_MS }, callTool) {
    const { host, world } = this;
    const { clock } = world;
    const modelName = model ?? (backup ? BACKUP_MODEL : host.card.model);
    const scope = new Scope({ parent: currentScope() });
    const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    let result = null, onCut = () => {};
    const say = (event) => {
      if (event.type === "result") result = event;
      for (const key of Object.keys(usage)) usage[key] += event.message?.usage?.[key] ?? 0;
    };
    if (backup || host.limitedUntil <= clock.now) for (const { signal } of signals) world.heard(host, signal);
    const code = await Promise.race([
      runIn(scope, () => world.play.turn({
        host, say, modelName, backup, onCut: (told) => { onCut = told; }, text: JSON.stringify({ snapshot, signals, messages }),
        people: snapshot.people, waiting: snapshot.work, free: snapshot.free, ended: snapshot.threads.filter((thread) => thread.ended),
        quiet: signals.filter(({ signal }) => signal === "quiet").map(({ thread }) => thread),
        callTool: living(scope, async (name, args) => callTool(name, structuredClone(args))),
      })),
      clock.sleep(timeoutMs).then(() => null),
    ]);
    scope.end();
    if (code === null) onCut();
    return { ok: code === 0, cut: code === null, limited: code === 1 && result?.is_error === true, model: modelName, usage, costUsd: world.code.ledger.usageCost(modelName, usage).costUsd };
  }
}
