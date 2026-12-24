/**
 * A small orchestrator for `pnpm sim --orchestrator` (`orchestrated.mjs`): one object holds a bot's work list and gives
 * its main chat a turn when there is a reason to, and one Workflow follows each helper. It exists to prove the
 * simulator can play such a system, and to be read by whoever plugs in a real one. No bot runs on it.
 */
import { WorkflowEntrypoint } from "cloudflare:workers";

const MINUTE = 60_000;
const [QUIET_MS, LOOK_MS, FULL_MS] = [10 * MINUTE, 2 * MINUTE, MINUTE];
/** Turns not started by a person keep this far apart, and mail between bots waits for a burst to end. */
const [GAP_MS, BURST_MS] = [15_000, 3000];
const PAUSED_MS = 60 * MINUTE;
const LIMITED_MS = 5 * MINUTE;
const RETRY_MS = 30_000;
/** A row settled this long ago that is still listed was not really answered, so it is work again. */
const SETTLED_MS = 5 * MINUTE;
const keyOf = (row) => `${row.id}:${row.version}`;
const idOf = (key) => key.split(":")[0];
const said = (text) => ({ ok: true, text });
const refused = (text) => ({ ok: false, text });

class Bot {
  constructor(ctx, env) {
    Object.assign(this, { storage: ctx.storage, env });
  }

  async #read() {
    return (await this.storage.get("bot")) ?? { who: null, threads: [], old: [], signals: [], messages: [], settled: {}, spent: {}, last: 0, state: "idle", paused: null };
  }

  /** Every change is one read and one write with nothing awaited between, so two never overwrite each other. */
  async #change(work) {
    let answer;
    this.tail = (this.tail ?? Promise.resolve()).then(async () => {
      const bot = await this.#read();
      answer = work(bot);
      await this.storage.put("bot", bot);
    });
    await this.tail;
    return answer;
  }

  async #soon(ms) {
    const [at, now] = [await this.storage.getAlarm(), Date.now()];
    if (at === null || at > now + ms) await this.storage.setAlarm(now + ms);
  }

  // ── What the simulator calls ──

  async deliver({ workspaceId, bot, owner, botName, item, urgent }) {
    await this.#change((state) => { state.who = { workspaceId, bot, owner, botName }; if (urgent && item.human) state.person = true; });
    await this.#soon(urgent ? 0 : BURST_MS);
    return { ok: true };
  }

  async status() {
    const bot = await this.#read();
    return { state: bot.paused ? "paused" : bot.state, spentUsd: bot.paused?.spentUsd ?? 0, raisedUsd: 0, health: { ok: true } };
  }

  async workList() {
    const { threads, old } = await this.#read();
    return { threads: [...threads, ...old].map(({ id, name, state, startedAt, endedAt = null }) => ({ id, name, state, startedAt, endedAt })) };
  }

  async nodeEvent(event) {
    if (event.type === "message") {
      const to = (await this.#read()).threads.find((thread) => thread.id === event.to && !thread.ended);
      const sent = to ? await this.env.NODES.message(to.id, event.text) : { error: "ended" };
      if (sent.error) await this.#told({ messages: [event] });
    } else await this.#tell(event.thread, { kind: "ended", ...event });
    return { ok: true };
  }

  // ── What its Workflows call ──

  async ended(id, { state, reason, report, session, conversation, costUsd = 0 }) {
    await this.#change((bot) => {
      const thread = bot.threads.find((each) => each.id === id);
      if (!thread || thread.ended) return;
      Object.assign(thread, { state: state === "done" ? "done" : "failed", reason, report, session, conversation, ended: true, endedAt: Date.now() });
      spend(bot, costUsd);
    });
    await this.#soon(BURST_MS);
  }

  async quiet(id) {
    await this.#told({ signals: [{ signal: "quiet", thread: id }] });
  }

  async #told({ signals = [], messages = [] }) {
    await this.#change((bot) => { bot.signals.push(...signals); bot.messages.push(...messages); });
    await this.#soon(BURST_MS);
  }

  async #tell(id, payload) {
    const run = await this.env.HELPER_RUN.get(id);
    await run.sendEvent({ type: "thread", payload }).catch((error) => { if (!/not_running/.test(error.message)) throw error; });
  }

  // ── The main chat ──

  /** The work list, every page of it. */
  async #rows() {
    const rows = [];
    for (let page = await this.env.CONTEXT.orient({}); ; page = await this.env.CONTEXT.orient({ workPage: page.nextPage })) {
      rows.push(...page.tasks);
      if (!page.nextPage) return rows;
    }
  }

  async #snapshot() {
    const [rows, card] = [await this.#rows(), await this.env.CONTEXT.card()];
    const bot = await this.#read();
    const now = Date.now();
    const held = new Set(bot.threads.flatMap((thread) => thread.keys.map(idOf)));
    const open = rows.filter((row) => row.disposition === "actionable" && !(now - bot.settled[keyOf(row)] < SETTLED_MS)).map((row) => ({ ...row, key: keyOf(row) }));
    const running = bot.threads.filter((thread) => !thread.ended).length;
    return {
      people: open.filter((row) => String(row.from).startsWith("@")),
      work: open.filter((row) => !String(row.from).startsWith("@") && !held.has(row.id)),
      threads: bot.threads, free: Math.max(0, Number(card.props.helper_limit) - running), limit: Number(card.props.daily_limit), bot,
    };
  }

  async alarm() {
    let now;
    try {
      now = await this.#snapshot();
    } catch {
      return this.#soon(RETRY_MS);
    }
    const { bot, people } = now;
    const ended = now.threads.some((thread) => thread.ended);
    const reason = people.length || ended || bot.signals.length || bot.messages.length || (now.work.length && now.free);
    const over = spentOf(bot) >= now.limit;
    if (!reason) {
      // Still paused while it is over its limit, though nothing waits: one pause, told of once.
      await this.#change((state) => { state.state = state.threads.length ? "running" : "idle"; if (!over) state.paused = null; });
      return over ? this.#soon(PAUSED_MS) : undefined;
    }
    // A person is answered past the limit, as the runner does; nothing new is started.
    if (over) {
      await this.#pause(bot);
      Object.assign(now, { work: [], free: 0 });
      if (!people.length && !ended && !bot.signals.length) return this.#soon(PAUSED_MS);
    } else if (bot.paused) await this.#change((state) => { state.paused = null; });
    if (!people.length && Date.now() < bot.last + GAP_MS) return this.#soon(bot.last + GAP_MS - Date.now());

    await this.#change((state) => { state.state = "running"; });
    const ask = { snapshot: { people, work: now.work, threads: now.threads, free: now.free }, signals: bot.signals, messages: bot.messages };
    const call = (name, args) => this.#tool(name, args, now);
    let turn = await this.env.MODEL.turn(ask, call);
    // The bot's own plan is at its limit: the model every user gets answers people, and work waits for the plan. Given
    // the failed threads too, it would start them three times into the same limit and call them blocked.
    const waits = turn.limited;
    if (waits && !people.length) return this.#soon(LIMITED_MS);
    if (waits) turn = await this.env.MODEL.turn({ snapshot: { people, work: [], threads: [], free: 0 }, backup: true }, call);
    await this.#change((state) => {
      state.last = Date.now();
      spend(state, turn.costUsd);
      if (!turn.ok || waits) return;
      state.signals = state.signals.slice(ask.signals.length);
      state.messages = state.messages.slice(ask.messages.length);
    });
    // One more look: something came during the turn, or it was cut off. A look with no reason costs no turn.
    await this.#soon(waits ? LIMITED_MS : turn.ok ? GAP_MS : 0);
  }

  /** Tells the person once a day, through the gateway's own limit check and notice. */
  async #pause(bot) {
    const spentUsd = spentOf(bot);
    if (bot.mailedOn === today()) return this.#change((state) => { state.paused = { spentUsd }; });
    const request = new Request("https://gateway.invalid/runner/start", { method: "POST", body: JSON.stringify({ ...bot.who, spentUsd, raisedUsd: 0, pausedMailed: false, inject: true }) });
    const answer = await this.env.GATEWAY.fetch(request).then((response) => response.json()).catch(() => ({}));
    await this.#change((state) => { state.paused = { spentUsd }; if (answer.mailed) state.mailedOn = today(); });
  }

  // ── The thread tools its turns use ──

  async #tool(name, args, now) {
    const bot = await this.#read();
    const thread = bot.threads.find((each) => each.id === args.thread);
    /** Settles rows; the ended thread asked about, or one with no row left to settle, moves to the old ones. */
    const settle = (keys) => this.#change((state) => {
      for (const key of keys) state.settled[key] = Date.now();
      const done = state.threads.filter((each) => each.ended && (each.id === args.thread || (each.keys.includes(args.key) && each.keys.every((key) => state.settled[key]))));
      state.threads = state.threads.filter((each) => !done.includes(each));
      state.old = [...done, ...state.old].slice(0, 100);
    });
    switch (name) {
      case "check_work": return said(JSON.stringify({ people: now.people, threads: bot.threads, work: now.work }));
      case "start_thread": {
        const rows = now.work.filter((row) => args.keys?.includes(row.key));
        return this.#start({ ...args, keys: rows.map((row) => row.key), tasks: rows.map(({ note, thread: mail }) => ({ note, thread: mail })) }, now);
      }
      case "nudge_thread": return (await this.env.NODES.message(args.thread, args.message)).error ? refused("That thread has ended.") : said("Sent.");
      case "stop_thread":
        if (!thread || thread.ended) return refused("There is no such running thread.");
        await this.#tell(thread.id, { kind: "stop" });
        return said("Stopping.");
      case "finish_thread":
        if (!thread?.ended) return refused("That thread is still working.");
        await settle(thread.keys);
        return said(`Settled ${thread.id}.`);
      case "restart_thread":
        if (!thread?.ended) return refused("That thread is still working.");
        await settle([]);
        return this.#start({ ...thread, brief: `${thread.brief}\n\n${args.change}` }, now);
      case "find_threads": return said(JSON.stringify({ threads: [...bot.threads.filter((each) => each.ended), ...bot.old].map(({ id, name: called, state }) => ({ id, name: called, state })) }));
      case "resume_thread": {
        const old = [...bot.threads, ...bot.old].find((each) => each.id === args.thread && each.ended);
        return old ? this.#start({ ...old, keys: args.keys ?? [], tasks: [], brief: args.message }, now) : refused("No ended thread has that id.");
      }
      case "settle_work":
        if (args.outcome === "blocked") {
          const [id, version] = args.key.split(":");
          await this.env.CONTEXT.orient({ block: { id, version, on: args.waits_on, until: Date.parse(args.deadline) } });
        }
        await settle([args.key]);
        return said("Settled.");
      default: return refused("There is no such tool.");
    }
  }

  async #start({ name, brief, size, keys, tasks, session = null, conversation = null }, now) {
    if (now.free <= 0) return refused("No thread slot is free.");
    now.free -= 1;
    // Written down before the run is made: one whose object stops in between is made again by the id it already has.
    const id = await this.#change((state) => {
      state.next = (state.next ?? 0) + 1;
      state.threads.push({ id: `t-${state.next}`, name, brief, size, keys, tasks, session, conversation, state: "working", ended: false, startedAt: Date.now() });
      return `t-${state.next}`;
    });
    await this.env.HELPER_RUN.create({ id, params: { thread: id, tasks, size, session, conversation } });
    return said(`Started ${id}: ${name}`);
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const spentOf = (bot) => bot.spent[today()] ?? 0;
const spend = (bot, usd) => { bot.spent = { [today()]: spentOf(bot) + usd }; };

/** One helper, from its start to its end: it finds a box, hears of the end, and looks when it hears nothing. */
class HelperRun extends WorkflowEntrypoint {
  async run({ payload: { thread, tasks, size, session, conversation } }, step) {
    const { NODES, BOT } = this.env;
    const run = thread;
    const start = () => step.do("start", () => NODES.start({ run, thread, tasks, size, place: "box", session, conversation }));
    let begun = await start();
    while (begun.error === "full") {
      await step.sleep("wait for a slot", FULL_MS);
      begun = await start();
    }
    let [progress, told] = [begun.lastProgressAt, false];
    for (;;) {
      const event = await step.waitForEvent("news", { type: "thread", timeout: LOOK_MS }).then(({ payload }) => payload, () => null);
      if (event?.kind === "stop") await step.do("stop", () => NODES.cancel(run));
      const now = event?.kind === "ended" ? event : await step.do("look", () => NODES.status(run));
      if (now.state !== "working") return step.do("end", () => BOT.ended(thread, now));
      if (now.lastProgressAt !== progress) [progress, told] = [now.lastProgressAt, false];
      const quiet = await step.do("time", async () => Date.now() - progress >= QUIET_MS);
      if (quiet && !told) {
        told = true;
        await step.do("say it is quiet", () => BOT.quiet(thread));
      }
    }
  }
}

export default { name: "the example orchestrator", Bot, workflows: { HELPER_RUN: HelperRun } };
