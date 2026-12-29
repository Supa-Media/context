/**
 * The scripted stand-ins for the model: a bot's main session or coordinator wakes, its helpers and its quick replies. No model is called.
 *
 * Each follows the runner's own instructions (`prompts.js`): the main session reads the work list, answers people
 * itself, hands every other piece of work to helpers, records what they finish and ends its turn when the list is
 * empty or the runner tells it to stop. Every turn takes simulated seconds and reports a token count, so wasted turns
 * and wasted runs show up in the score. What a stand-in decides is fixed by the seed; it never judges well or badly.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { luckOf } from "./clock.mjs";
import { REQUEST_SECONDS, addUsage, noUsage } from "./tokens.mjs";

/** Tokens one turn reports, and how they are weighed as one number: a cached token costs a tenth of a fresh one. */
export const TURN = {
  main: { input_tokens: 1500, output_tokens: 450, cache_creation_input_tokens: 2500, cache_read_input_tokens: 60_000 },
  // A coordinator's session is trimmed at 60,000 tokens, so its cached part stays about half a main session's.
  wake: { input_tokens: 1500, output_tokens: 300, cache_creation_input_tokens: 2500, cache_read_input_tokens: 30_000 },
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
/** How often the box reads whether a helper's processes are busy (`MEMORY_SAMPLE_MS` in `helperPool.mjs`). */
const BUSY_MS = 5000;
const isList = (answer) => Array.isArray(answer);
const noteOf = (answer) => (isList(answer) ? answer.map((row) => row.note).filter((note) => typeof note === "string") : [String(answer?.note ?? answer)]).join(" ");

/** The model's turns for one process: each takes time, counts tokens and can meet a slow or limited provider. */
function session(world, host, kind, say, modelName, { backup = false, key = null, talks = kind, given = 1 } = {}) {
  const engine = host.bot.engine ?? "claude-code";
  const talk = world.meter.open({ engine, kind: talks, model: engine === "codex" ? "codex" : modelName, key });
  const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  /** What it used on nothing by itself, and the pieces of mail that share it at the end. */
  const shared = noUsage(), about = [];
  let turns = 0;
  return {
    get turns() { return turns; },
    /** Names what this conversation is about, for what it uses on no one piece of mail. */
    concerns(threads) { about.push(...threads); },
    // The model every user gets is not on the bot's own plan, so that plan's limit does not stop it.
    limited: () => !backup && host.limitedUntil > world.clock.now,
    async turn(low, high, attempt = null) {
      let seconds = world.random.between(low, high);
      const requests = talk.shape.requests * (kind === "helper" ? seconds / REQUEST_SECONDS : 1 + (talk.shape.more ?? 0) * (Math.max(1, given) - 1));
      // "Slow down": the program is turned away once or more and tries again, so every turn takes far longer.
      if (world.slowUntil > world.clock.now) seconds += world.random.between(20, 90);
      await world.clock.sleep(seconds * 1000);
      turns += 1;
      const spent = TURN[kind];
      for (const key of Object.keys(usage)) usage[key] += spent[key];
      const used = world.meter.ask(talk, requests, world.clock.now);
      if (attempt) world.ledger.place(talk.kind, used, [attempt.thread]);
      else addUsage(shared, used);
      world.spend(kind, { tokens: weigh(spent), model: modelName, usage: spent, attempt, host });
      say({ type: "assistant", message: { id: `m${turns}`, usage: spent, content: [{ type: "tool_use", id: `t${turns}`, name: kind === "wake" ? "mcp__context__fetch" : "work", input: {} }] } });
      say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${turns}`, content: "done" }] } });
    },
    end(result, extra = {}) {
      world.ledger.place(talk.kind, shared, about);
      say({ type: "result", subtype: "success", is_error: false, num_turns: turns, result, usage, ...extra });
    },
  };
}

export function stagehands(world) {
  const { clock, random, context } = world;
  const hang = () => new Promise(() => {});

  /** One process's go at one piece of mail: its turns count as finished work only if it is the one that closes it. */
  const trying = (id) => ({ thread: context.find(id), finished: false });

  /** The piece of work behind a row: a piece of mail, or the change a project the bot holds is on. */
  const jobOf = (row) => context.find(row.thread) ?? context.changeOf(row.note);

  /** Answers every person's message on the list, one at a time; true when there was one. */
  async function answerPeople(box, model, rows) {
    const people = rows.filter((row) => row.disposition === "actionable" && row.status === "unclaimed" && String(row.from).startsWith("@"));
    for (const row of people) {
      const claimed = await box.work("claim", row.claim);
      if (claimed?.error) continue;
      context.read(row.thread);
      const attempt = trying(row.thread);
      await model.turn(8, 16, attempt);
      await model.turn(5, 10, attempt);
      attempt.finished = context.answer(row.thread, box.bot.mail, "main session");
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
        else await box.work("blocked", claim, "person", "@owner", context.dayAfter(), "three helpers stopped on it");
      }
    }
    return groups.filter((group) => group.status === "running").length;
  }

  async function main(box, { say, env }) {
    const model = session(world, box.host, "main", say, env.MODEL);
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
    if (box.host.leaves > 0) {
      box.host.leaves -= 1;
      if (isList(rows)) for (const row of rows) context.read(row.thread);
      await model.turn(4, 8);
      model.end("Nothing to do now.");
      return 0;
    }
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

  /** A thread's messages between two turns: it reads what came, and sends one to each other thread when the day says so. */
  function messages(box, group) {
    if (!box.canMessage()) return;
    seenIn(box.takeNudges(group), "its thread read it");
    if (!world.takeFault("message", box.host)) return;
    for (const to of box.otherThreads(group)) {
      const words = `Scripted message from t-${group} to ${to}.`;
      const sent = world.stalled(box.host, `message to ${to}`);
      sent.words = words;
      box.sendMessage(group, to, words);
    }
  }
  /** Marks the messages whose words are in `text` as having arrived. */
  function seenIn(text, how) {
    for (const stall of world.stalls) if (stall.words && String(text).includes(stall.words)) stall.noticed(how);
  }

  /** Claude Code's own file for a helper's conversation. False when it is told to go on with one that isn't there. */
  function conversation(box, env, input) {
    const [, how, session] = /^--(resume|session-id) (\S+)$/.exec(env.HELPER_SESSION ?? "") ?? [];
    if (!session) return true;
    // A helper without a worktree inherits this process's cwd; Claude Code encodes that cwd into its project folder.
    const project = String(process.cwd()).replace(/[^A-Za-z0-9]/g, "-");
    const file = join(box.host.home, ".claude/projects", project, `${session}.jsonl`);
    if (how === "resume" && !existsSync(file)) return false;
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ type: "user", message: { role: "user", content: input } })}\n`);
    if (how === "resume") for (const stall of world.stalls) if (stall.reopens && stall.host === box.host && readFileSync(file, "utf8").split("\n").length > 2) stall.noticed("reopened with its conversation");
    return true;
  }

  async function helper(box, child, input) {
    const { host } = box;
    world.helperStarted(host);
    const began = clock.now;
    const own = /^--(?:resume|session-id) (\S+)$/.exec(child.scope.env.HELPER_SESSION ?? "")?.[1];
    const model = session(world, host, "helper", (event) => child.say(event), child.scope.env.MODEL, { key: own ? `${host.name} ${own}` : null });
    const group = Number(/for group (\d+):/.exec(input)?.[1] ?? 0);
    // A thread that goes on with words alone is given no rows.
    const tasks = group === 0 ? [] : JSON.parse(input.slice(input.indexOf("\n[", input.indexOf(`for group ${group}:`)) + 1).split("\n")[0]);
    const knows = world.conversationOf(host, own ?? `${host.runs} ${group}`);
    if (model.limited()) {
      model.end(LIMITED, { is_error: true });
      return 1;
    }
    if (!conversation(box, child.scope.env, input)) return 1;
    for (const thread of tasks.map(jobOf).filter(Boolean)) {
      context.read(thread.id);
      thread.workers.add(child);
      // A silent helper that went with its box is dealt with once its work is taken up again.
      for (const stall of world.stalls) if (stall.on === thread.id && !stall.child.scope.alive) stall.noticed("started again");
      const attempt = trying(thread.id);
      child.project = thread.related ? thread.project : null;
      if (thread.related || thread.loose) knows.asks.add(thread.id);
      // The first ask on a project costs a helper its reading; a helper already on it has done that.
      if (world.readIn > 0 && thread.related && !knows.projects.has(thread.project)) {
        for (let minute = 0; minute < world.readIn; minute += 1) await model.turn(HELPER_TURN_SECONDS * 0.7, HELPER_TURN_SECONDS * 1.3);
        knows.projects.add(thread.project);
      }
      if (thread.kind !== "work") {
        await model.turn(15, 40, attempt);
        attempt.finished = context.answer(thread.id, host.bot.mail, "helper");
        continue;
      }
      while (thread.left > 0) {
        messages(box, group);
        if (world.takeFault("hang", host)) {
          const stall = Object.assign(world.stalled(host, `helper ${group}`), { on: thread.id, child });
          child.silent = true;
          child.onDie = () => stall.noticed("stopped");
          return hang();
        }
        if (thread.heavy > 0 && thread.left <= thread.heavy) {
          // One long silent command, such as a full test run. Its processes are busy, which counts as progress
          // (`sampleHelpers`); waiting for the slot does not.
          await box.withHeavySlot(async () => {
            for (const end = clock.now + thread.left * 60_000; clock.now < end;) {
              await clock.sleep(Math.min(BUSY_MS, end - clock.now));
              child.thread?.progress();
            }
          });
          thread.left = 0;
        } else {
          // A counted piece takes just its own time, so its requests are the ones that were counted.
          const part = thread.requests === null ? 1 : Math.min(1, thread.left);
          await model.turn(HELPER_TURN_SECONDS * part * (thread.requests === null ? 0.7 : 1), HELPER_TURN_SECONDS * part * (thread.requests === null ? 1.3 : 1), attempt);
          thread.left -= HELPER_TURN_SECONDS / 60;
        }
      }
      if (thread.held) child.thread?.opened?.(`example/project#${Number(thread.id.slice(2))}`);
      attempt.finished = context.answer(thread.id, host.bot.mail, "helper");
    }
    knows.minutes += (clock.now - began) / 60_000;
    model.end("Did the work and replied in its thread.");
    return 0;
  }

  async function reply(box, child, input) {
    const model = session(world, box.host, "reply", (event) => child.say(event), child.scope.env.MODEL);
    child.say({ type: "system", subtype: "init", session_id: crypto.randomUUID() });
    if (model.limited()) return 1;
    const thread = /"thread":"([^"]+)"/.exec(input)?.[1];
    const attempt = trying(thread);
    await model.turn(8, 14, attempt);
    if (context.isOpen(thread)) {
      context.read(thread);
      await model.turn(8, 16, attempt);
      attempt.finished = context.answer(thread, box.bot.mail, "quick reply");
    }
    model.end("Replied.");
    return 0;
  }

  /** One wake of the box coordinator (`coordinator.mjs`): what the loop wrote for it, and the real thread tools. */
  function wake(box, child, input) {
    const work = async (args) => {
      const answer = await box.work(...args);
      return answer?.error ? { ok: false, error: answer.hint } : { ok: true, out: typeof answer === "string" ? answer : JSON.stringify(answer) };
    };
    const [people = "", rest = ""] = input.split(/\nYour threads:|\nYou have no threads\./);
    const rows = (text) => text.split("\n").filter((line) => line.startsWith("- {")).map((line) => JSON.parse(line.slice(2)));
    return turn({
      host: box.host, say: (event) => child.say(event), modelName: child.scope.env.MODEL, onCut: (told) => { child.onDie = told; }, text: input,
      people: rows(people), waiting: rows(rest),
      ended: [...rest.matchAll(/^- (t-\d+) "[^"]*": (\w+).*Ended: settle it now/gm)].map(([, id, state]) => ({ id, state })),
      quiet: [...input.matchAll(/^- Thread (t-\d+) has been quiet/gm)].map(([, id]) => id),
      free: Number(/\((\d+) thread slots? free\)/.exec(rest)?.[1] ?? 0),
      adds: world.code.coordinatorTools.TOOLS.some(({ name }) => name === "add_to_thread"),
      callTool: (name, args) => world.code.coordinatorTools.callTool(name, args, { dir: box.dir, env: child.scope.env, work, gh: async () => ({ ok: false, error: "no GitHub here" }) }),
    });
  }

  /**
   * One turn of a bot's main chat, whichever orchestrator gave it: answers people, settles threads that ended, stops
   * quiet ones, starts the waiting work and ends its turn. It acts only through the thread tools it is handed, so two
   * orchestrators are scored on the same decisions. `text` is all it was told; `onCut` takes what to do if it is stopped.
   */
  async function turn({ host, say, modelName, backup = false, onCut, text, people, waiting, ended, quiet, free, adds = false, callTool }) {
    // On an orchestrator every turn is a conversation of its own. The box's coordinator goes on in one, until a deploy
    // takes its home. A person's message takes a step of its own below, so it is not counted among what was `given`.
    const model = session(world, host, "wake", say, modelName, { backup, given: 1 + ended.length + waiting.length, ...(host.system ? { talks: "turn" } : { key: `${host.name} coordinator ${host.image}` }) });
    say({ type: "system", subtype: "init", session_id: crypto.randomUUID() });
    if (model.limited()) {
      model.end(LIMITED, { is_error: true });
      return 1;
    }
    if (world.takeFault("hang-main", host)) {
      const stall = world.stalled(host, "coordinator turn");
      onCut(() => stall.noticed("cut off"));
      return hang();
    }
    const used = (name) => say({ type: "assistant", message: { content: [{ type: "tool_use", name }] } });
    const tool = (name, args) => (used("mcp__threads__" + name), callTool(name, args));
    const tries = (host.tries ??= new Map());

    seenIn(text, "its coordinator read it");
    await model.turn(4, 9);
    for (const row of people) {
      context.read(row.thread);
      const attempt = trying(row.thread);
      await model.turn(6, 12, attempt);
      // A question about finished work: the newest old thread is the one that did it.
      if (context.find(row.thread)?.reopen) {
        const found = await tool("find_threads", { words: "asked for" });
        const [old] = found.ok ? JSON.parse(found.text).threads : [];
        if (old) await tool("resume_thread", { thread: old.id, message: "The person asks for one more change." });
      }
      used("mcp__context__write");
      attempt.finished = context.answer(row.thread, host.bot.mail, "coordinator");
    }
    if (ended.length + quiet.length + waiting.length > 0) await model.turn(4, 10);
    for (const thread of quiet) await tool("stop_thread", { thread });
    const listed = ended.length ? await tool("check_work", {}) : null; // refused once a stopped run's folder is gone
    const reports = listed?.ok ? JSON.parse(listed.text).threads : [];
    // A row that has gone from the list is known by the key it had on it.
    const rowOf = (host.rows ??= new Map()), plain = (key) => key.split(":")[0];
    for (const row of waiting) rowOf.set(plain(row.key), jobOf(row));
    model.concerns([...waiting.map(jobOf), ...ended.flatMap(({ id }) => (reports.find((each) => each.id === id)?.keys ?? []).map((key) => rowOf.get(plain(key))))]);
    for (const { id, state } of ended) {
      const { keys = [] } = reports.find((each) => each.id === id) ?? {};
      if (state !== "failed") await tool("finish_thread", { thread: id, evidence: "checked the thread's report" });
      else if (keys.every((key) => (tries.get(key) ?? 0) < 3)) {
        for (const key of keys) tries.set(key, (tries.get(key) ?? 0) + 1);
        await tool("restart_thread", { thread: id, change: "The last thread stopped before it finished; carry on from its worktree." });
      } else for (const key of keys) await tool("settle_work", { key, outcome: "blocked", evidence: "three threads stopped on it", waits_on: "person", which: "@owner", deadline: context.dayAfter() });
    }
    const job = jobOf;
    // With `starts` under 1 it takes only that share of the work by itself, however often it is shown the rest.
    const takes = (row) => world.starts >= 1 || luckOf(`${world.seed} starts ${job(row)?.id}`).next() < world.starts;
    const quick = waiting.filter((row) => job(row)?.kind !== "work").slice(0, 6);
    const starts = [...(quick.length ? [{ name: "Answer the bots' questions", description: "Questions from other bots.", size: "small", keys: quick.map((row) => row.key) }] : []),
      ...waiting.filter((row) => job(row)?.kind === "work" && !row.with && takes(row)).map((row) => ({ name: "Do the work asked for", description: "One piece of the day's work.", size: job(row).size, keys: [row.key] }))];
    if (adds) for (const row of waiting.filter((each) => each.with && job(each)?.related && takes(each))) await tool("add_to_thread", { thread: row.with, message: "One more ask on your project.", keys: [row.key] });
    // One a turn is turned away when an earlier one took its row along; the slot it would have had goes to the next.
    let started = 0;
    for (const start of starts) if (started < free && (await tool("start_thread", { ...start, brief: "Do what the ask says and reply in its thread." })).ok) started += 1;
    await model.turn(3, 6);
    model.end("Answered who was waiting and handed out the work.");
    return 0;
  }

  return { main, wake, turn, helper, reply };
}
