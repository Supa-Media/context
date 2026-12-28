/**
 * A coordinator run's main process (SUPA-325, the box only). The bot's card says `coordinator: on`, so its main session
 * does no task work: this loop sleeps until someone writes, a thread ends or the runner sends a signal, then gives the
 * bot's small model one turn of at most 90 seconds and sleeps again. It ends when nothing is left to do and no thread
 * runs, so a person who writes while threads work is always answered here; no reply slot stands in for it.
 *
 * - **What a turn may use** is set by its command (`coordinatorModels.mjs`, Claude Code or Codex): the harness's own
 *   tools are off, and Context and the thread tools (`coordinatorTools.mjs`) are the only ones left.
 * - **One session goes on** across wakes and runs (`session.json` in COORDINATOR_HOME, part of the kept workspace). Past
 *   `SESSION_LIMIT_TOKENS` the next wake starts a new one from the last turns' own one-line records.
 * - **Every wake starts from a fresh snapshot** (`work snapshot`): who waits for an answer, the threads, the work.
 * - **Context is asked little**: one connection serves every turn (`coordinatorRelay.mjs`), and the work list is read again
 *   only after new mail or a turn that may have changed it.
 * - **A person who writes mid-turn** is told to that turn (`midTurnPeople.mjs`), and to the next one if still waiting.
 * - **No thread stays free while there is work for it**: what a turn leaves is started for it (`keepBusy.mjs`).
 * - **A thread that ended to wait for GitHub wakes nobody** (`waits.mjs`) and keeps the run going until that is over, an
 *   hour at most; a run that is out of time leaves it to the next one.
 * - Turns' output goes to stdout as it came, then one result line with the whole run's tokens (`scripts.js` `resultCommand`).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { fromPerson } from "./personFirst.mjs";
import { humanReplyModel } from "./humanReplyPlan.mjs";
import { coordinatorEnds } from "./replyEnds.mjs";
import { COORDINATOR_MODELS } from "./coordinatorModels.mjs";
import { startRelay } from "./coordinatorRelay.mjs";
import { KNOWN_FILE, TOLD_DIR, replyWatch, toldAt, toldNames } from "./midTurnPeople.mjs";
import { readPeople, savePeople } from "./peopleNote.mjs";
import { forgetMoved, keepBusyOn, picksOf, saveStarts, startPicks, startsIn } from "./keepBusy.mjs";
import { MAX_WAIT_MS } from "./waits.mjs";
import { endWait, heldIn, overOf } from "./threadWaits.mjs";
import { MAX_RECAPS, PERSON_TURN_MS, SESSION_LIMIT_TOKENS, TURN_MS, addUsage, againOf, leftOf, noUsage, unreached, wakeText } from "./coordinatorWake.mjs";

/** The timings of one loop; tests shorten them. */
export const TIMES = Object.freeze({
  poll: 500, turn: TURN_MS, turnForPerson: PERSON_TURN_MS, kill: 5_000,
  // A burst of anything but a person's message is one wake, and such wakes keep a distance: each one is a model turn.
  burst: 3_000, gap: 15_000,
  // Reading the work list may be slow in a large workspace: a waiting person's turn does not wait long for it.
  refresh: 60_000, refreshForPerson: 8_000,
  backoff: [5_000, 20_000, 60_000], limited: 300_000,
  // After the pool stops the last threads, one more turn records them; then the run's own last steps need the time.
  last: 120_000,
  // How soon work the box had no room for is tried again while threads run (`keepBusy.mjs`).
  room: 60_000,
  // How long a thread may wait for GitHub before its coordinator is woken for it anyway (`waits.mjs`).
  wait: MAX_WAIT_MS,
});
/** Turns one run may take before only a person's message wakes it again. */
export const MAX_TURNS = 150;
/** In the run's folder: `{model, doing}`, kept as each turn goes. */
export const NOW_FILE = "coordinator-now.json";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };
const writeJson = (file, value) => { writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 }); renameSync(file + ".tmp", file); };
const names = (dir, pattern) => (existsSync(dir) ? readdirSync(dir).filter((name) => pattern.test(name)).sort() : []);

/** Runs a program in a process group of its own, stopped at `timeoutMs` or when `until()` says so. */
function runProgram(program, args, { env, cwd, input = "", timeoutMs, killMs, until = null, poll = 250, onChild = () => {}, onLine = null }) {
  return new Promise((resolve) => {
    let stdout = "", rest = "", cut = false, done = false, killer = null;
    const child = spawn(program, args, { env, cwd, detached: true, stdio: ["pipe", "pipe", "inherit"] });
    onChild(child);
    const kill = (signal) => { try { process.kill(-child.pid, signal); } catch { /* gone */ } };
    const stop = () => {
      if (cut) return;
      cut = true;
      kill("SIGTERM");
      killer = setTimeout(() => kill("SIGKILL"), killMs);
    };
    const timer = setTimeout(stop, timeoutMs);
    const watch = until ? setInterval(() => { if (until()) stop(); }, poll) : null;
    const end = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer); clearTimeout(killer); clearInterval(watch);
      onChild(null);
      resolve({ code, cut, stdout });
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (onLine === null) return;
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      lines.forEach(onLine);
    });
    child.on("error", () => end(127));
    child.on("close", (code) => { kill("SIGKILL"); end(code); });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** The kept session: its id (null for a new one), how full it is, and one line about each of the last turns. */
export function loadSession(home, harness = "claude-code", model = null) {
  const saved = readJson(join(home, "session.json"));
  // A bot moved to another harness can't open the old one's session; its records still carry over.
  // Nor does another model go on in it: it would take the old one's words, "I run on ..." among them, for its own.
  const same = UUID.test(saved?.id ?? "") && (saved.harness ?? "claude-code") === harness && (model === null || saved.model === model);
  return {
    harness,
    model: model ?? saved?.model ?? null,
    id: same ? saved.id : null,
    context: same && Number.isFinite(saved.context) ? saved.context : 0,
    total: same && saved.total && typeof saved.total === "object" ? saved.total : null,
    recaps: (Array.isArray(saved?.recaps) ? saved.recaps : []).filter((r) => typeof r?.text === "string").slice(-MAX_RECAPS),
  };
}

export async function coordinate({ dir = "/tmp/botrun", env = process.env, times = TIMES, claude = null, emit = (text) => process.stdout.write(text), lib = dirname(fileURLToPath(import.meta.url)), onChild = () => {}, relay = null, readNote = readPeople } = {}) {
  const home = env.COORDINATOR_HOME || join(env.HOME, ".coordinator");
  mkdirSync(home, { recursive: true });
  const model = humanReplyModel(env);
  const kept = Object.fromEntries(["PATH", "HOME", "INBOX_BOT", "INBOX_HELPER_LIMIT", "HELPER_MODELS", "HELPER_CLASSES", "HELPER_HARNESS", "HEAVY_LOCK", "HEAVY_LOCK_SCRIPT", "BOX_MEMORY_MIB", "MODEL", "PERSON_FIRST", "RELIABLE_ASKS", "NODE_EXTRA_CA_CERTS", "GH_TOKEN", "SSL_CERT_FILE", "COORDINATOR", "COORDINATOR_HOME", "KEEP_BUSY", "THREAD_MORE", "THREAD_RESUME", "THREAD_WAITS", "CLAUDE_CONFIG_DIR"]
    .filter((name) => typeof env[name] === "string").map((name) => [name, env[name]]));
  const harness = Object.hasOwn(COORDINATOR_MODELS, env.HELPER_HARNESS ?? "") ? env.HELPER_HARNESS : "claude-code";
  const models = COORDINATOR_MODELS[harness];
  const own = readJson(join(dir, "mcp.json"))?.mcpServers;
  // Without it each turn connects to Context itself, as before.
  const near = relay && own?.context?.url ? await relay(own.context.url).catch(() => null) : null;
  const servers = { ...own, ...(near ? { context: { ...own.context, url: near.url } } : {}), threads: { command: "node", args: [join(lib, "coordinatorTools.mjs")], env: { ...kept, COORDINATOR_DIR: dir } } };
  const people = await readNote(near?.url ?? own?.context?.url, env.INBOX_CARD_PATH);
  savePeople(dir, people);
  const prompt = [readFileSync(join(dir, "prompt.txt"), "utf8"), people].filter(Boolean).join("\n\n");
  const prepared = models.prepare({ dir, home, env, lib, servers, prompt });
  for (const name of [KNOWN_FILE, TOLD_DIR]) rmSync(join(dir, name), { recursive: true, force: true });

  const startedAt = Date.now();
  const deadline = Number(env.POOL_DEADLINE_MS) > 0 ? Number(env.POOL_DEADLINE_MS) : Infinity;
  const session = loadSession(home, harness, model);
  const saveSession = () => { try { writeJson(join(home, "session.json"), session); } catch { /* the next run starts a new one */ } };
  // What it is on now, for the runner's poll (`workSignal.js`): the turn's model, and the tool it last called. A turn's
  // output is written only once the turn is over, so it can't say.
  const on = { model, doing: null };
  const say = (doing) => {
    if (on.doing === doing && doing !== null) return;
    on.doing = doing;
    try { writeJson(join(dir, NOW_FILE), on); } catch { /* it only says less */ }
  };
  const heard = (line) => {
    let row, tool;
    try { row = JSON.parse(line); tool = models.tool(row); } catch { return; }
    replies.hear(row);
    if (typeof tool === "string") say(tool);
  };
  const replies = replyWatch(); // what the turn that is going has sent
  const usage = noUsage();
  const shown = new Set(); // inbox and signal files a turn has seen
  const seen = new Set(); // signals by thread, kind and time: the runner may send one twice
  const ends = new Set(); // threads whose end a turn has seen
  const told = new Set(); // messages between threads a turn has seen
  const carried = new Map(); // people's messages told mid-turn that the next turn still has to be shown, by file name
  const asked = new Map(); // how many turns were shown each unanswered message
  const waitingSince = new Map(); // when the loop first saw each unanswered message, for the runner's log
  let left = new Set(); // work and ended threads it has looked at twice and left as they are
  let steers = [], turns = 0, calls = 0, offered = false, fails = 0, idle = 0, cut = false, last = { text: "", limited: false };
  let groups = [], again = "start", lastTurnAt = 0, burstAt = 0;
  // Work left while a thread is free is started for it (`keepBusy.mjs`), unless the bot is at its daily limit.
  const busy = keepBusyOn(env.KEEP_BUSY), startedAgo = startsIn(home);
  const warned = new Set(); // rows it was told would be started for it
  let atLimit = false, started = [], roomAt = 0;
  const leaves = (snapshot) => (busy && !atLimit ? picksOf(snapshot, startedAgo).flatMap(({ keys }) => keys) : []);

  const program = (command, args, options) => runProgram(command, args, { env, killMs: times.kill, onChild, ...options });
  const personFile = (name) => { const item = readJson(join(dir, "inbox", name)); return item !== null && fromPerson(item); };
  const freshPerson = (known) => names(join(dir, "inbox"), /\.json$/).some((name) => !shown.has(name) && !known.has(name) && personFile(name));
  const cameAt = (name) => { try { return statSync(join(dir, "inbox", name)).mtimeMs; } catch { return Date.now(); } };
  const isFor = (item, row) => row.note === item.note && (!item.thread || !row.thread || row.thread === item.thread);
  const refresh = async (timeoutMs, known = null) => {
    const result = await program(join(dir, "work"), ["refresh"], { timeoutMs, ...(known ? { until: () => freshPerson(known), poll: times.poll } : {}) });
    return result.code === 0 && !result.cut;
  };
  let now = null, fresh = false, lookedAt = 0;
  const look = async () => {
    const readAt = Date.now();
    const result = await program(join(dir, "work"), ["snapshot"], { timeoutMs: 20_000 });
    fresh = false;
    // One read that fails must not end the loop while threads run: the last snapshot stands until the next one.
    try { now = JSON.parse(result.stdout); } catch (error) { if (now === null) throw error; return now; }
    fresh = true;
    lookedAt = readAt;
    if (Array.isArray(now.steer)) steers.push(...now.steer);
    forgetMoved(startedAgo, [...now.work, ...(now.rest ?? [])]);
    groups = now.threads.filter((t) => !t.ended).map((t) => t.id.slice(2));
    // One it settled or reopened without waiting for GitHub waits no more. A wait recorded after this snapshot was
    // read is not in the snapshot yet: leave it for the next look instead of settling a live one.
    for (const [group, since] of held()) {
      if (since > lookedAt) continue;
      if (!now.threads.some((t) => t.id === "t-" + group)) endWait(dir, group, "settled");
    }
    return now;
  };
  /** Starts what the coordinator left. True when a thread started; `roomAt` is when to try what the box refused again. */
  const fill = async () => {
    roomAt = 0;
    const seen = await look();
    if (!busy || atLimit || !fresh) return false;
    const { threads, added, refused } = await startPicks(picksOf(seen, startedAgo).filter(({ keys }) => keys.every((key) => warned.has(key))), async (args) => {
      const { code, cut, stdout } = await program(join(dir, "work"), args, { timeoutMs: 30_000 });
      return { ok: code === 0 && !cut, out: stdout };
    }, startedAgo);
    if (refused) roomAt = Date.now() + times.room;
    if (threads.length || added) try { saveStarts(home, startedAgo); } catch { /* it may be started once more */ }
    if (!threads.length) return false;
    started.push(...threads);
    await look();
    return true;
  };
  const running = () => groups.some((group) => !existsSync(join(dir, `helper-${group}.json`)));
  /** Threads that ended to wait for GitHub, by group; one that has waited too long is let go of here. */
  const held = () => {
    const still = heldIn(dir);
    for (const [group, since] of still) if (Date.now() - since >= times.wait) { endWait(dir, group, "long"); still.delete(group); }
    return still;
  };
  const ended = () => {
    const waits = held();
    return names(dir, /^helper-\d+\.json$/).filter((name) => !ends.has(name) && !waits.has(name.slice(7, -5)));
  };
  const collect = () => {
    const events = [...carried.values()];
    for (const folder of ["inbox", "signals"]) for (const name of names(join(dir, folder), /\.json$/)) {
      if (shown.has(name) || carried.has(name)) continue;
      const item = readJson(join(dir, folder, name));
      if (item === null) continue;
      if (item.type === "signal") {
        const id = [item.thread, item.signal, item.at].join("|");
        const group = String(item.thread ?? "").slice(2);
        // The end of a thread is seen here first, from its result file; the runner's word for it is old news.
        if (seen.has(id) || (["finished", "failed", "exited"].includes(item.signal) && ends.has(`helper-${group}.json`)) || (item.signal === "finished" && held().has(group))) { shown.add(name); continue; }
        seen.add(id);
        // GitHub is done with what a thread waited on. One nobody waits for any more is old news.
        if (item.signal?.startsWith("wait_") && Date.parse(item.at) >= startedAt) {
          const how = item.signal.slice(5);
          if (held().has(group)) endWait(dir, group, how);
          else if (overOf(dir, group) !== how) { shown.add(name); rmSync(join(dir, folder, name), { force: true }); continue; }
        }
        // Thread ids start again at t-1 in every run, so one the last run left behind is never read as this run's.
        if (Date.parse(item.at) < startedAt) item.lastRun = true;
        else if (item.signal === "budget" && !item.thread) atLimit = true;
      }
      // When it came is read now: reading the work list moves the file out of the inbox.
      events.push({ name, item, file: join(dir, folder, name), came: cameAt(name) });
    }
    return events;
  };

  const turn = async (text, timeoutMs) => {
    if (session.id && session.context > SESSION_LIMIT_TOKENS) { models.drop(session.id, prepared, env); session.id = null; }
    const attempt = async () => {
      const resume = session.id !== null;
      const id = session.id ?? randomUUID();
      const input = text(resume ? [] : session.recaps);
      say(null);
      const result = await program(claude ?? models.program, models.args(prepared, { model, session: { id, resume } }), { cwd: home, input, timeoutMs, onLine: heard, env: { ...env, MODEL: model, ...models.env(prepared) } });
      say("waiting");
      emit(result.stdout.endsWith("\n") || !result.stdout ? result.stdout : result.stdout + "\n");
      const outcome = models.outcome(result, prepared, session);
      addUsage(usage, outcome.usage);
      calls += outcome.calls;
      offered ||= outcome.offered === true;
      if (outcome.acted) Object.assign(session, { id: outcome.sessionId ?? id, context: outcome.context, total: outcome.total ?? null });
      return { ...outcome, resume };
    };
    let outcome = await attempt();
    // A kept session that can't be opened (its file went with an old workspace) fails before it says anything.
    if (!outcome.ok && !outcome.acted && !outcome.cut && !outcome.limited && outcome.resume) {
      session.id = null;
      outcome = await attempt();
    }
    turns += 1;
    if (outcome.text && outcome.ok) session.recaps = [...session.recaps, { at: new Date().toISOString(), text: outcome.text.slice(-400) }].slice(-MAX_RECAPS);
    saveSession();
    return outcome;
  };

  for (;;) {
    if (Date.now() > deadline + times.last) break;
    const events = collect();
    const finished = ended();
    const person = events.some((e) => fromPerson(e.item));
    if (!again && !events.length && !finished.length) {
      if (roomAt > 0 && (Date.now() >= roomAt || (!running() && !held().size))) await fill();
      if (!running() && (!held().size || Date.now() >= deadline)) break;
      burstAt = 0;
      await sleep(times.poll);
      continue;
    }
    if (!person && again !== "start") {
      if (turns >= MAX_TURNS) {
        again = null;
        if (!running()) break;
        for (const e of events) shown.add(e.name);
        for (const name of finished) ends.add(name);
        continue;
      }
      if (!again) {
        burstAt ||= Date.now();
        if (Date.now() < Math.max(burstAt + times.burst, lastTurnAt + times.gap)) {
          await sleep(times.poll);
          for (const e of events) if (e.item.type === "signal") seen.delete([e.item.thread, e.item.signal, e.item.at].join("|"));
          continue;
        }
      }
    }
    burstAt = 0;
    // New mail means the list is old. `work start` read it a moment ago for the first turn.
    if (again !== "start" && events.some((e) => e.item.type !== "signal")) await refresh(person ? times.refreshForPerson : times.refresh);
    const before = await look();
    for (const p of before.people) if (!waitingSince.has(p.key)) {
      // From when their message reached the box, so the wait for the turn before is counted.
      const came = events.filter((e) => fromPerson(e.item) && isFor(e.item, p)).map((e) => e.came);
      waitingSince.set(p.key, Math.min(Date.now(), ...came));
    }
    // A thread stopped and restarted in one turn ends after that turn's snapshot and is settled before the next: there is
    // nothing to tell, and its result file must not wake the model again and again (2026-12-23, one bot every 15 seconds).
    if (fresh) for (const name of finished) if (!before.threads.some((t) => name === `helper-${t.id.slice(2)}.json`)) ends.add(name);
    if (!again && !events.length && finished.every((name) => ends.has(name))) continue;
    // A slow provider can use up a whole turn before a reply is sent. The next one then only answers, with longer to do it;
    // everything else is in the turn after. Bounded, so a message it cannot answer never holds the rest back for good.
    const focus = cut && before.people.some((p) => (asked.get(p.key) ?? 0) < 4);
    const messages = focus ? [] : (before.messages ?? []).filter((m) => !told.has(m.id)).slice(0, 20);
    const leftNow = before.room !== 0 && (again === "left" || (again === "work" && idle > 0)) ? leaves(before) : [];
    const turnAt = Date.now();
    try { writeJson(join(dir, KNOWN_FILE), [...shown, ...events.map((e) => e.name)]); } catch { /* then nobody is told mid-turn */ }
    const outcome = await turn((recaps) => wakeText({ snapshot: before, messages, events: events.map((e) => e.item), recaps, steers, cut, focus, retry: again === "people", started, left: leftNow.length }), focus ? Math.max(times.turn, Math.min(times.turnForPerson, deadline + times.last - Date.now())) : times.turn);
    lastTurnAt = Date.now();
    last = outcome;
    cut = outcome.cut;
    if (outcome.ok || outcome.acted) {
      for (const e of events) {
        shown.add(e.name);
        carried.delete(e.name);
        if (e.item.type === "signal") rmSync(e.file, { force: true }); // what stays in the inbox is handed to the next run
      }
      for (const t of before.threads) if (t.ended && !t.waits) ends.add(`helper-${t.id.slice(2)}.json`);
      for (const p of before.people) asked.set(p.key, (asked.get(p.key) ?? 0) + 1);
      for (const m of messages) told.add(m.id);
      steers = [];
      started = [];
      for (const key of leftNow) warned.add(key);
    } else for (const e of events) if (e.item.type === "signal") seen.delete([e.item.thread, e.item.signal, e.item.at].join("|"));
    if (!outcome.ok) {
      fails += 1;
      await look();
      if ((outcome.limited || fails > times.backoff.length) && !running()) break;
      const until = Date.now() + (outcome.limited ? times.limited : times.backoff[Math.min(fails, times.backoff.length) - 1]);
      while (Date.now() < until && Date.now() < deadline + times.last) await sleep(Math.min(times.poll, Math.max(1, until - Date.now())));
      again = "retry";
      continue;
    }
    fails = 0;
    // Every person's message no turn was started with, told or come after the last tool call. Read before the work list
    // is, which moves their files out of the inbox; only one not told yet cuts that read short.
    const unseen = names(join(dir, "inbox"), /\.json$/).filter((name) => !shown.has(name))
      .map((name) => ({ name, item: readJson(join(dir, "inbox", name)), file: join(dir, "inbox", name), came: cameAt(name) })).filter((e) => e.item !== null && fromPerson(e.item));
    const read = outcome.changed && await refresh(times.refresh, new Set([...events.map((e) => e.name), ...toldNames(dir)]));
    const after = await look();
    // Who was told mid-turn has their answer when this turn sent one after that and they are on no list read since: their
    // message starts no turn of its own. Anyone else is an event of the next turn, which comes at once. An ack leaves its
    // row on the list, and a list that was cut, is late or was not read again proves nothing.
    const answered = [];
    for (const e of unseen) {
      if (read && fresh && !after.moreWork && replies.answered(e.item, toldAt(dir, e.name)) && ![...after.people, ...after.work].some((row) => isFor(e.item, row))) {
        waitingSince.set(e.name, e.came);
        shown.add(e.name);
        answered.push({ key: e.name });
      } else carried.set(e.name, e);
    }
    // For the runner's log (`replyEndLog.js`): who this turn answered, how long they had waited and in which turn.
    if (fresh) try {
      const stats = coordinatorEnds({ stats: readJson(join(dir, "human-stats.json")), before: { people: [...before.people, ...answered] }, after, first: waitingSince, asked, at: Date.now(), durationMs: Date.now() - turnAt });
      if (stats) writeJson(join(dir, "human-stats.json"), stats);
    } catch { /* a log only */ }
    again = focus ? "rest" : againOf({ snapshot: after, before, asked, idle, left });
    if (!focus) left = leftOf({ left, snapshot: after, before, idle });
    idle = after.moved !== before.moved ? 0 : idle + 1;
    // The run doesn't rest, or end, on work a free thread could do: it is told once, and then the work is started for it.
    if (!again) {
      const open = leaves(after);
      // With no room on the box, telling it would only cost a turn: the work is started when there is room.
      if (after.room === 0) for (const key of open) warned.add(key);
      if (open.some((key) => !warned.has(key))) again = "left";
      else if (open.length) await fill();
    }
  }
  near?.close();
  const blind = unreached({ turns, calls, offered, failed: fails > 0, limited: last.limited, snapshot: now });
  // A session that says it has no tools would go on believing it.
  if (blind) { if (session.id) models.drop(session.id, prepared, env); Object.assign(session, { id: null, context: 0, total: null, recaps: [] }); saveSession(); }
  const failed = fails > 0 || blind;
  emit(JSON.stringify({ type: "result", subtype: blind ? "error_no_tools" : failed ? "error_during_execution" : "success", is_error: failed, num_turns: turns, ...(failed && last.limited ? { limited: true } : {}),
    // How its last Codex turn ended, for the run's log and note (`scripts.js` `terminalFailure`): this row is written after the turn's own.
    ...(fails > 0 && harness === "codex" ? { codexTurn: last.cut ? "cut" : "failed", error: { message: String(last.error ?? "").slice(0, 2000) } } : {}), result: failed ? last.text.slice(0, 500) : `${turns} wakes`, model, usage }) + "\n");
  return { turns, failed, usage };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let child = null;
  // The run's own stop reaches the turn's process group too, which is not this one.
  process.on("SIGTERM", () => { if (child) try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } process.exit(143); });
  const { failed } = await coordinate({ relay: startRelay, onChild: (next) => { child = next; } });
  process.exit(failed ? 1 : 0);
}
