/**
 * The node runner, played: what an orchestrator outside the box may ask of a bot's cloud box (SUPA-367,
 * docs/decisions/app-and-console/one-kind-of-bot.md). It can `start` a helper, send it a `message`, `cancel` it and ask
 * its `status`; it decides nothing. The helper itself is the script the box coordinator's helpers run (`bots.mjs`), on
 * the same box, prices and heavy slots, so two orchestrators differ only in what they decide.
 *
 * When the box goes, its helpers go without a word and `status` says `gone`. A helper's end is told until the bot's
 * object takes it, so it may be told twice. The one thing kept is a copy of an ended helper's conversation, outside the
 * box: `conversation` names it, and `start` takes that name beside `session` to go on with it on a box that lost it.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Box } from "./box.mjs";
import { runIn } from "./clock.mjs";

const MINUTE = 60_000;
const [ASK_MS, START_MS, TELL_AGAIN_MS, TELL_TIMES] = [200, 300, 30_000, 10];
const USAGE = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];
const TOLD = ["run", "thread", "state", "reason", "report", "session", "conversation", "model", "usage", "costUsd", "startedAt", "lastProgressAt"];
const groupOf = (thread) => Number(/^t-(\d{1,6})$/.exec(thread)?.[1] ?? 0);

/** A box that only runs helpers: no main session, no supervisor and no work list of its own. */
export class NodeBox extends Box {
  constructor(world, host, instance) {
    super(world, host, instance);
    mkdirSync(this.dir, { recursive: true });
    this.runs = new Map();
  }

  #of(group) {
    return [...this.runs.values()].findLast((run) => groupOf(run.thread) === group);
  }

  // A helper's messages: the orchestrator carries them, so a thread never reaches another by itself.
  canMessage() {
    return true;
  }

  takeNudges(group) {
    return this.#of(group)?.inbox.splice(0).join("\n") ?? "";
  }

  otherThreads(group) {
    return this.host.system.threads().map((thread) => thread.id).filter((id) => id !== `t-${group}`);
  }

  sendMessage(group, to, text) {
    this.tell({ type: "message", from: `t-${group}`, to, text });
  }

  tell(event, times = TELL_TIMES) {
    runIn(this.scope, () => {
      let taken = false;
      void this.host.system.call("nodeEvent", structuredClone(event)).then(() => { taken = true; }, () => {});
      if (times > 1) this.world.clock.after(TELL_AGAIN_MS, () => { if (!taken) this.tell(event, times - 1); });
    });
  }

  /** A run's record, before anything has happened to it. */
  record(fields) {
    const { now } = this.world.clock;
    const record = { state: "working", startedAt: now, lastProgressAt: now, usage: Object.fromEntries(USAGE.map((key) => [key, 0])), costUsd: 0, inbox: [], ...fields };
    this.runs.set(record.run, record);
    return record;
  }

  ended(record, outcome) {
    Object.assign(record, { state: outcome.status, reason: outcome.reason ?? null, report: outcome.report ?? null });
    if (this.scope.alive) this.tell({ type: "ended", ...said(record) });
    this.rest();
    return record;
  }

  run({ run, thread, tasks, model, session, resumed }) {
    const { clock, code } = this.world;
    const child = this.spawn("node-run", [""], { env: { MODEL: model, HELPER_SESSION: `--${resumed ? "resume" : "session-id"} ${session}` } });
    const record = this.record({ run, thread, model, session, child });
    // The box's own reading of a busy helper, as the pool gives it to a thread.
    child.thread = { progress: () => { record.lastProgressAt = clock.now; } };
    let rest = "", result = null;
    child.stdout.on("data", (chunk) => {
      record.lastProgressAt = clock.now;
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      for (const event of lines.map((line) => JSON.parse(line))) {
        if (event.type === "result") result = event;
        for (const key of USAGE) record.usage[key] += event.message?.usage?.[key] ?? 0;
      }
      record.costUsd = code.ledger.usageCost(model, record.usage).costUsd;
    });
    child.once("close", (exit, signal) => {
      const outcome = code.helperPool.helperOutcome({ code: exit, signal, killed: record.cancelled ? "stopped" : null, sawResult: result !== null, isError: result?.is_error === true, subtype: result?.subtype, report: result?.result });
      if (this.scope.alive) record.conversation = this.host.system.keep(session);
      this.ended(record, outcome);
    });
    child.stdin.end(`A helper for group ${groupOf(thread)}:\n${JSON.stringify(tasks)}\n`);
    return record;
  }

  /** A box with nothing to run stays its card's `warm_minutes`, as the runner keeps one, then goes. */
  rest() {
    if (this.helpers().length > 0) return;
    const { clock } = this.world;
    clock.cancel(this.idle);
    this.idle = runIn(null, () => clock.after(Math.max(5000, Number(this.host.card.warm_minutes) * MINUTE), () => {
      if (this.host.box === this && this.helpers().length === 0) this.host.crash();
    }));
  }
}

const said = (record) => Object.fromEntries(TOLD.map((key) => [key, structuredClone(record[key] ?? null)]));

/** Claude Code's own file for a helper's conversation, in the bot's home. */
export const conversationFile = (host, session) => join(host.home, ".claude/projects", String(process.cwd()).replace(/[^A-Za-z0-9]/g, "-"), `${session}.jsonl`);

/** `env.NODES` for one bot. A refusal is `{ error }`; a box that can't start, or went while starting, throws. */
export function nodesOf(host) {
  const { world } = host;
  const { clock, code } = world;
  const find = (run) => host.box?.runs.get(run) ?? null;
  const limit = () => Math.min(Number(host.card.helper_limit), host.box.fit(host.box.heavy.held));

  async function start({ run, thread, tasks = [], size, model, place = "box", session = null, conversation = null }) {
    await clock.sleep(START_MS);
    if (typeof run !== "string" || run === "" || groupOf(thread) === 0) throw new TypeError("a run needs its key, and a thread id such as t-3");
    if (place !== "box") return { error: "no_computer" };
    // The same start sent twice is one helper.
    if (find(run)) return said(find(run));
    if (host.box === null) {
      if (host.brokenStarts > 0) {
        host.brokenStarts -= 1;
        throw new Error("no capacity");
      }
      host.box = new NodeBox(world, host, code.boxFor(Number(host.card.helper_limit)).instance);
      host.runs += 1;
    }
    const { box } = host;
    if (box.bootedAt > clock.now) await clock.sleep(box.bootedAt - clock.now);
    if (!box.scope.alive) throw new Error("the box went while the helper was starting");
    if (find(run)) return said(find(run));
    if (box.helpers().length >= limit()) return { error: "full" };
    if (session !== null && !existsSync(conversationFile(host, session))) {
      const copy = host.system.kept.get(conversation);
      if (copy === undefined) return said(box.ended(box.record({ run, thread, session }), { status: "failed", reason: "sessionGone" }));
      mkdirSync(dirname(conversationFile(host, session)), { recursive: true });
      writeFileSync(conversationFile(host, session), copy);
    }
    return said(box.run({ run, thread, tasks, model: model ?? code.modelFor(host.card, size), session: session ?? crypto.randomUUID(), resumed: session !== null }));
  }
  const asked = (work) => async (...args) => {
    await clock.sleep(ASK_MS);
    return work(...args);
  };
  const working = (run) => (find(run)?.state === "working" ? find(run) : null);
  return {
    start,
    status: asked((run) => (find(run) ? said(find(run)) : { run, state: "gone" })),
    message: asked((run, text) => (working(run) ? (working(run).inbox.push(String(text)), { ok: true }) : { error: "ended" })),
    cancel: asked((run) => {
      const record = working(run);
      if (!record) return { error: "ended" };
      record.cancelled = true;
      record.child.die("SIGTERM");
      return { ok: true };
    }),
  };
}
