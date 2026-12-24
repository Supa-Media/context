/**
 * The scripted stand-ins for the model: a bot's main session, its helpers and its quick replies. No model is called.
 *
 * Each follows the runner's own instructions (`prompts.js`): the main session reads the work list, answers people
 * itself, hands every other piece of work to helpers, records what they finish and ends its turn when the list is
 * empty or the runner tells it to stop. Every turn takes simulated seconds and reports a token count, so wasted turns
 * and wasted runs show up in the score. What a stand-in decides is fixed by the seed; it never judges well or badly.
 */

/** Tokens one turn reports, and how they are weighed as one number: a cached token costs a tenth of a fresh one. */
const TURN = {
  main: { input_tokens: 1500, output_tokens: 450, cache_creation_input_tokens: 2500, cache_read_input_tokens: 60_000 },
  helper: { input_tokens: 1000, output_tokens: 600, cache_creation_input_tokens: 2000, cache_read_input_tokens: 45_000 },
  reply: { input_tokens: 1500, output_tokens: 250, cache_creation_input_tokens: 3000, cache_read_input_tokens: 20_000 },
};
export const weigh = (usage) => usage.input_tokens + usage.output_tokens * 5 + usage.cache_creation_input_tokens * 1.25 + usage.cache_read_input_tokens * 0.1;
/** Seconds between a helper's turns: each is a tool call or a few lines, so the supervisor sees it move. */
export const HELPER_TURN_SECONDS = 60;
/** What the scripted work needs at least: one turn to answer, or a helper's turns for the minutes of a piece of work. */
export const neededFor = (thread) => (thread.kind === "work" ? weigh(TURN.helper) * Math.max(1, (thread.minutes * 60) / HELPER_TURN_SECONDS) : weigh(TURN.reply));

const MAX_TURNS = 150;
const LIMITED = "You've hit your session limit";
const isList = (answer) => Array.isArray(answer);
const noteOf = (answer) => (isList(answer) ? answer.map((row) => row.note).filter((note) => typeof note === "string") : [String(answer?.note ?? answer)]).join(" ");

/** The model's turns for one process: each takes time, counts tokens and can meet a slow or limited provider. */
function session(world, host, kind, say) {
  const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  let turns = 0;
  return {
    get turns() { return turns; },
    limited: () => host.limitedUntil > world.clock.now,
    async turn(low, high) {
      let seconds = world.random.between(low, high);
      // "Slow down": the program is turned away once or more and tries again, so every turn takes far longer.
      if (world.slowUntil > world.clock.now) seconds += world.random.between(20, 90);
      await world.clock.sleep(seconds * 1000);
      turns += 1;
      const spent = TURN[kind];
      for (const key of Object.keys(usage)) usage[key] += spent[key];
      world.spend(host, kind, weigh(spent));
      say({ type: "assistant", message: { id: `m${turns}`, usage: spent, content: [{ type: "tool_use", id: `t${turns}`, name: "work", input: {} }] } });
    },
    end(result, extra = {}) {
      say({ type: "result", subtype: "success", is_error: false, num_turns: turns, result, usage, ...extra });
    },
  };
}

export function stagehands(world) {
  const { clock, random, context } = world;
  const hang = () => new Promise(() => {});

  /** Answers every person's message on the list, one at a time; true when there was one. */
  async function answerPeople(box, model, rows) {
    const people = rows.filter((row) => row.disposition === "actionable" && row.status === "unclaimed" && String(row.from).startsWith("@"));
    for (const row of people) {
      const claimed = await box.work("claim", row.claim);
      if (claimed?.error) continue;
      context.read(row.thread);
      await model.turn(8, 16);
      await model.turn(5, 10);
      context.answer(row.thread, box.bot.mail, "main session");
      await box.work("verified", row.claim, "replied in the thread");
    }
    return people.length > 0;
  }

  /** Hands out as much unclaimed work as the box says it can take now: one group per piece of work. */
  async function dispatch(box, model, rows, tries) {
    const ready = rows.filter((row) => row.disposition === "actionable" && row.status !== "claimed" && row.status !== "next run" && !String(row.from).startsWith("@"));
    if (ready.length === 0) return 0;
    const budget = String(await box.work("budget"));
    const free = Number(/(\d+) free\. Light/.exec(budget)?.[1] ?? /Helpers: (\d+) of (\d+)/.exec(budget)?.slice(1).reduce((running, limit) => limit - running) ?? 0);
    const work = ready.filter((row) => context.find(row.thread)?.kind === "work");
    const quick = ready.filter((row) => context.find(row.thread)?.kind !== "work");
    // "Put mail asks together": bots' questions share one small helper.
    const groups = [...(quick.length ? [["small", ...quick.slice(0, 6).map((row) => row.claim)]] : []), ...work.map((row) => [context.find(row.thread)?.size ?? "medium", row.claim])].slice(0, Math.max(0, free));
    if (groups.length === 0) return 0;
    await model.turn(6, 14);
    const answer = await box.work("dispatch", ...groups.flatMap((group, i) => (i ? ["+", ...group] : group)));
    if (answer?.error) return 0;
    for (const group of groups) for (const claim of group.slice(1)) tries.set(claim, (tries.get(claim) ?? 0) + 1);
    return groups.length;
  }

  /** Records every helper that finished; the number of groups still running. */
  async function reconcile(box, model, answer, tries) {
    const groups = answer.filter((row) => Number.isSafeInteger(row.group));
    for (const { status, keys } of groups.filter((group) => group.status !== "running")) {
      await model.turn(4, 9);
      for (const claim of keys) {
        const recorded = status === "done" ? await box.work("verified", claim, "checked the helper's evidence") : null;
        if (recorded && !recorded.error) continue;
        if ((tries.get(claim) ?? 0) < 3 || recorded?.error) await box.work("retry", claim, "the helper stopped before it finished; carry on from its worktree");
        else await box.work("blocked", claim, "owner", "the work can be finished", context.dayAfter(), "three helpers stopped on it");
      }
    }
    return groups.filter((group) => group.status === "running").length;
  }

  async function main(box, { say, env }) {
    const model = session(world, box.host, "main", say);
    say({ type: "system", subtype: "init", session_id: crypto.randomUUID() });
    if (model.limited()) {
      model.end(LIMITED, { is_error: true });
      return 1;
    }
    if (world.takeFault("hang-main", box.host)) {
      const stall = world.stalled(box.host, "main session");
      box.main.onDie = () => stall.noticed("stopped");
      return hang();
    }
    const fast = Boolean(env.RUN_SCOPE);
    const tries = new Map();
    await model.turn(8, 15);
    let rows = await box.work("overview");
    while (model.turns < MAX_TURNS) {
      if (!isList(rows)) rows = [];
      if (model.limited()) {
        model.end(LIMITED, { is_error: true });
        return 1;
      }
      const answered = await answerPeople(box, model, rows);
      if (!fast) await dispatch(box, model, rows, tries);
      const held = await box.work("helpers");
      const running = isList(held) ? await reconcile(box, model, held, tries) : 0;
      const told = noteOf(held);
      if (/wrap up/i.test(told)) break;
      // Told to finish and that helpers go on by themselves, a session mostly ends there and then.
      if (/short run/i.test(told) && (running === 0 || random.chance(0.75))) break;
      if (!answered && running === 0 && !fast) {
        const waited = await box.work("wait");
        if (/^quiet|short run|wrap up/i.test(String(waited))) break;
      }
      await model.turn(4, 10);
      rows = await box.work("refresh", "--overview");
      if (fast && isList(rows) && !rows.some((row) => row.disposition === "actionable" && row.status === "unclaimed")) break;
    }
    await model.turn(4, 8);
    model.end("done");
    return 0;
  }

  async function helper(box, child, input) {
    const { host } = box;
    const model = session(world, host, "helper", (event) => child.say(event));
    const group = Number(/for group (\d+):/.exec(input)?.[1] ?? 0);
    const tasks = JSON.parse(input.slice(input.indexOf("\n[", input.indexOf(`for group ${group}:`)) + 1).split("\n")[0]);
    if (model.limited()) {
      model.end(LIMITED, { is_error: true });
      return 1;
    }
    for (const thread of tasks.map((task) => context.find(task.thread)).filter(Boolean)) {
      context.read(thread.id);
      thread.workers.add(child);
      if (thread.kind !== "work") {
        await model.turn(15, 40);
        context.answer(thread.id, host.bot.mail, "helper");
        continue;
      }
      while (thread.left > 0) {
        if (world.takeFault("hang", host)) {
          const stall = world.stalled(host, `helper ${group}`);
          child.onDie = () => stall.noticed("stopped");
          return hang();
        }
        if (thread.heavy > 0 && thread.left <= thread.heavy) {
          // One long silent command, such as a full test run.
          await box.withHeavySlot(() => clock.sleep(thread.left * 60_000));
          thread.left = 0;
        } else {
          await model.turn(HELPER_TURN_SECONDS * 0.7, HELPER_TURN_SECONDS * 1.3);
          thread.left -= HELPER_TURN_SECONDS / 60;
        }
      }
      context.answer(thread.id, host.bot.mail, "helper");
    }
    model.end("Did the work and replied in its thread.");
    return 0;
  }

  async function reply(box, child, input) {
    const model = session(world, box.host, "reply", (event) => child.say(event));
    child.say({ type: "system", subtype: "init", session_id: crypto.randomUUID() });
    if (model.limited()) return 1;
    const thread = /"thread":"([^"]+)"/.exec(input)?.[1];
    await model.turn(8, 14);
    if (context.isOpen(thread)) {
      context.read(thread);
      await model.turn(8, 16);
      context.answer(thread, box.bot.mail, "quick reply");
    }
    model.end("Replied.");
    return 0;
  }

  return { main, helper, reply };
}
