/**
 * The coordinator's thread tools (SUPA-325): a small MCP server over stdio that `claude -p` starts for each turn
 * (`coordinator.mjs`). With Claude Code's built-in tools off, this and Context are all a coordinator can use, so "the
 * coordinator does no task work" holds whatever its model decides. Every change goes through `/tmp/botrun/work`, one
 * argument each and never a shell, so the ledger's own checks still apply.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { canAdd } from "./coordinatorLedger.mjs";
import { projectOf } from "./keepBusy.mjs";
import helperWorktrees from "./helperWorktrees.cjs";
import { MAX_ROWS, isLoose, mayJoin } from "./threadMore.mjs";
import { closedFor, currentOf, findRecords, readRecords, recordsOn } from "./threadRecords.mjs";
import { WAITS_ON, WHICH, overAlready } from "./blockers.mjs";

const text = (description) => ({ type: "string", description });
const THREAD = text("The thread's id, such as t-3.");
const SIZE = { type: "string", enum: ["small", "medium", "large"], description: "small, medium or large: how capable a model the work needs." };
const APART = { type: "string", enum: ["independent_review", "different_code", "cannot_wait"], description: "Only to give rows a thread of their own, apart from the thread on their project or on other small asks, and why: independent_review (the thread that did the work can't also judge it), different_code (it changes none of the same files), cannot_wait (it is due before that thread could be through)." };
const tool = (name, description, properties, required) => ({ name, description, inputSchema: { type: "object", properties, required, additionalProperties: false } });

export const TOOLS = [
  tool("start_thread", "Start a thread on a batch of related work. Pass the keys of all the work rows it covers, copied exactly; leave keys out for a task that has no row. Rows of a project that a thread is already on go to that thread instead, small asks about no project share one, and a project's other open rows come along.",
    { name: text("What a person would call the task, a few words."), description: text("One sentence saying what it is about, for finding this thread again later."), brief: text("What done looks like, what is known, limits, and where to reply."), size: SIZE, keys: { type: "array", items: { type: "string" }, description: "Work row keys." }, apart: APART }, ["name", "description", "brief", "size"]),
  tool("add_to_thread", "Give a running thread more to do, with the work rows it covers. It does this in the same conversation once it is through with what it is on, so it is never stopped for it.",
    { thread: THREAD, message: text("What to do, and where to reply."), keys: { type: "array", items: { type: "string" }, description: "Work row keys, copied exactly." } }, ["thread", "message"]),
  tool("nudge_thread", "Send a running thread a message. It reads it at its next step, or on Codex once it is through with what it is on.", { thread: THREAD, message: text("What it should know or do.") }, ["thread", "message"]),
  tool("stop_thread", "Stop a running thread. You are woken when it has ended, with its last words.", { thread: THREAD }, ["thread"]),
  tool("finish_thread", "Settle a thread that ended with its work done.", { thread: THREAD, evidence: text("What proves it: a link, a run, a reply.") }, ["thread", "evidence"]),
  tool("restart_thread", "Start an ended thread's work again in a new thread.", { thread: THREAD, change: text("What was left undone and what to do differently."), size: SIZE }, ["thread", "change"]),
  tool("find_threads", "Search your old threads, from this run and earlier ones, newest first. Every word must match something about the thread: its name, description, brief, result, pull request, note or mail thread.", { words: text("What to look for. Leave it out for the newest ones.") }, []),
  tool("resume_thread", "Reopen a thread that ended, now or in an earlier run, with its whole conversation, and give it something more to do. It goes on under a new id.",
    { thread: THREAD, message: text("What it should do now, what has changed since, and where to reply."), keys: { type: "array", items: { type: "string" }, description: "Keys of the work rows this covers, copied exactly." }, size: SIZE }, ["thread", "message"]),
  tool("settle_work", "Settle one work row that has no running thread: done, cancelled (someone entitled to said so), or blocked.",
    { key: text("The row's key, copied exactly."), outcome: { type: "string", enum: ["done", "cancelled", "blocked"] }, evidence: text("What proves it, who cancelled it, or what was tried."), waits_on: { type: "string", enum: [...WAITS_ON], description: "Blocked: what it waits on. If it is none of these, it isn't blocked." }, which: text(`Blocked: which one. ${WHICH}.`), deadline: text("Blocked: when to look again, YYYY-MM-DD.") }, ["key", "outcome", "evidence"]),
  tool("check_work", "Your people, threads and work list as they are now.", {}, []),
  tool("read_report", "An ended thread's whole report.", { thread: THREAD }, ["thread"]),
  tool("check_pull_request", "A pull request's state and checks.", { repo: text("owner/name"), number: { type: "integer" } }, ["repo", "number"]),
];

const run = (program, args, timeout = 30_000) => new Promise((resolve) => {
  execFile(program, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
    resolve({ ok: !error, out: String(stdout).trim(), error: String(stderr).trim().slice(0, 600) || "That didn't work." }));
});

const NOT_KEPT = "Old threads aren't kept for this bot right now. Start a new one with start_thread.";

/** What a thread started again after a memory stop is told, so it does not run the same thing into the same limit. */
const memoryNote = (thread, env = process.env) => thread?.stopped
  ? `\n\nThe last attempt was stopped by the box. ${thread.stopped} Don't start with that same command: run what it covers in smaller parts, one at a time (one package, a few test files), stop servers and browsers you no longer need first, and leave the whole of it to the pull request's checks if it can't be split. ${helperWorktrees.worktreesOff(env.HELPER_WORKTREES) ? "What it left uncommitted may still be in its worktree." : "Its worktree and any uncommitted changes were removed; check its branch or pull request."}`
  : "";

/** An old thread as a search shows it. */
const shown = (record, was, env) => {
  const closed = record.endedAt ? closedFor(record, env) : null;
  return {
    id: record.id, name: record.name, ...(record.description ? { description: record.description } : {}), state: record.state,
    started: new Date(record.startedAt).toISOString(), ...(record.endedAt ? { ended: new Date(record.endedAt).toISOString() } : {}),
    ...(was.length ? { was } : {}), ...(record.pr ? { pr: record.pr } : {}), ...(record.rows?.length ? { rows: record.rows } : {}),
    ...(record.result ? { result: record.result.slice(0, 300) } : {}), ...(closed ? { conversation: `gone: ${closed}` } : {}),
  };
};

/** One tool call: `{ ok, text }`. `work(args)` and `gh(args)` answer as `run` does. */
export async function callTool(name, args, { dir, env = process.env, work = (list) => run(join(dir, "work"), list), gh = (list) => run("gh", list) }) {
  const fail = (words) => ({ ok: false, text: words });
  const answer = (result, words) => (result.ok ? { ok: true, text: words ?? result.out } : fail(result.error));
  const snapshot = async (...more) => {
    const result = await work(["snapshot", ...more]);
    return result.ok ? JSON.parse(result.out) : null;
  };
  const threadOf = async () => (await snapshot("--all"))?.threads.find((t) => t.id === args.thread) ?? null;
  const start = async (size, title, brief, keys, { description, resume } = {}) => {
    const result = await work(["thread", size, title, brief, ...(description ? ["about=" + description] : []), ...(resume ? ["resume=" + resume] : []), ...keys]);
    if (!result.ok) return fail(result.error);
    return { ok: true, text: `Started t-${JSON.parse(result.out).dispatched[0]}: ${title}` };
  };
  /** `start_thread` with its rows kept to one thread a project: some go to the thread already on it, and the rest of a project's come along. */
  const startBatch = async (keys) => {
    const now = await snapshot("--all");
    const rows = new Map([...(now?.people ?? []), ...(now?.work ?? []), ...(now?.rest ?? [])].map((row) => [row.key, row]));
    const joins = Map.groupBy(keys.filter((key) => rows.has(key) && mayJoin(rows.get(key)) && now.threads.some((t) => t.id === rows.get(key).with && !t.ended)), (key) => rows.get(key).with);
    const given = new Set(), said = [];
    for (const [thread, some] of joins) {
      if (!(await work(["add", thread, args.brief, ...some])).ok) continue;
      for (const key of some) given.add(key);
      said.push(`${thread} is already on that project, so it was given ${some.length === 1 ? "that row" : `${some.length} of the rows`} and does ${some.length === 1 ? "it" : "them"} next.`);
    }
    const own = keys.filter((key) => !given.has(key));
    if (!own.length) return { ok: true, text: said.join(" ") };
    // Small asks started one by one share a thread too: told to bundle them, bots still gave 3 in 5 helpers a single ask.
    const small = !given.size && args.size === "small" && own.every((key) => rows.has(key) && mayJoin(rows.get(key)) && isLoose(rows.get(key)));
    const shared = small && now.threads.find((t) => !t.ended && t.takes >= own.length);
    if (shared && (await work(["add", shared.id, `${args.name}: ${args.brief}`, ...own])).ok) {
      return { ok: true, text: `Given to ${shared.id}, which is on other small asks and does ${own.length === 1 ? "this one" : "these"} next. To give it a thread of its own, say why in apart.` };
    }
    const projects = new Set(own.map((key) => projectOf(rows.get(key)?.note)).filter(Boolean));
    const along = [...rows.values()].filter((row) => !own.includes(row.key) && row.disposition === "actionable" && mayJoin(row) && !row.onIt && !row.with && projects.has(projectOf(row.note)))
      .map((row) => row.key).slice(0, Math.max(0, MAX_ROWS - own.length));
    const started = await start(args.size, args.name, args.brief + (along.length ? "\n\nThe project's other open rows are yours too: do what each asks." : ""), [...own, ...along], { description: args.description });
    if (!started.ok) return said.length ? { ok: true, text: `${said.join(" ")} The others were not started: ${started.text}` } : started;
    return { ok: true, text: [started.text, ...(along.length ? [`It also took the project's other ${along.length === 1 ? "open row" : `${along.length} open rows`}.`] : []), ...said].join(" ") };
  };
  /**
   * A row about to be blocked goes to the thread already on its project (SUPA-473, 2026-12-26: rows were recorded as
   * blocked while the bot's own thread was doing what they waited for). Null when the block may stand: no thread is on
   * it, the thread has just ended, or the row may not join one (`mayJoin`).
   */
  const joinInstead = async (now) => {
    if (!canAdd(env)) return null;
    const row = [...(now?.people ?? []), ...(now?.work ?? []), ...(now?.rest ?? [])].find((each) => each.key === args.key);
    if (!row?.with || !mayJoin(row) || !now.threads.some((t) => t.id === row.with && !t.ended)) return null;
    const waits = [args.waits_on, args.which].filter(Boolean).join(" ");
    const given = await work(["add", row.with, `This row is about the project you are on. Your coordinator was about to record it as blocked${waits ? ` on ${waits}` : ""}: ${args.evidence}\nDo what it asks if your work settles it. If it still waits, say in your report on what.`, args.key]);
    if (given.ok) return { ok: true, text: `Not blocked: ${row.with} is on that project, so it was given that row and does it next. You are woken when it ends.` };
    return /as many rows as one takes/.test(given.error) ? fail(`${row.with} is on that project, and has all the rows it can take. Leave this row: it comes back to you when that thread ends.`) : null;
  };
  switch (name) {
    case "start_thread": {
      const keys = Array.isArray(args.keys) ? args.keys.map(String) : [];
      if (keys.length && !APART.enum.includes(args.apart) && canAdd(env)) return startBatch(keys);
      return start(args.size, args.name, args.brief, keys, { description: args.description });
    }
    case "add_to_thread": return answer(await work(["add", args.thread, args.message, ...(Array.isArray(args.keys) ? args.keys.map(String) : [])]), "Added. It does this once it is through with what it is on.");
    case "nudge_thread": return answer(await work(["nudge", args.thread, args.message]), `Sent. It reads it ${env.HELPER_HARNESS === "codex" ? "once it is through with what it is on" : "at its next step"}.`);
    case "stop_thread": return answer(await work(["stop", args.thread]), "Stopping. You are woken when it has ended.");
    case "check_work": {
      const now = await snapshot("--all");
      if (!now) return fail("The work list can't be read right now.");
      const { moved: _moved, ...rest } = now;
      return { ok: true, text: JSON.stringify({ ...rest, threads: rest.threads.map(({ report: _report, brief: _brief, ...t }) => t) }) };
    }
    case "read_report": {
      const group = /^t-(\d{1,6})$/.exec(args.thread ?? "")?.[1];
      try { return { ok: true, text: JSON.stringify(JSON.parse(readFileSync(join(dir, `helper-${group}.json`), "utf8"))) }; } catch { return fail("That thread has no report yet."); }
    }
    case "finish_thread": {
      const thread = await threadOf();
      if (!thread) return fail("There is no such open thread.");
      if (!thread.ended) return fail("That thread is still working. Nudge it, stop it, or wait for it to end.");
      if (thread.state === "failed") return fail("That thread failed, so its work isn't done. Restart it, or settle its rows with settle_work.");
      let released = 0;
      for (const key of thread.keys) {
        const done = await work(["verified", key, args.evidence]);
        if (done.ok) continue;
        // The row moved on while the thread worked (usually its own reply): the claim is let go, and whatever is
        // still open comes back as work.
        const gone = await work(["retry", key, "The row changed while a thread worked on it. It reported: " + args.evidence]);
        if (!gone.ok) return fail(done.error);
        released += 1;
      }
      if (!released) return { ok: true, text: `Settled ${thread.id}.` };
      const now = await snapshot("--all");
      if (!now) return { ok: true, text: `Settled ${thread.id}. ${released} of its rows changed meanwhile; check_work shows any still open.` };
      const ids = new Set(thread.keys.map((key) => key.split(":")[0]));
      const open = [...now.people, ...now.work].filter((row) => ids.has(row.key.split(":")[0])).map((row) => row.key);
      return { ok: true, text: `Settled ${thread.id}.${open.length ? ` Still open, because something was written there while it worked: ${open.join(", ")}. If its own reply is the newest line, or the newest line asks you nothing, settle_work it now; else start a thread for what is new.` : ""}` };
    }
    case "restart_thread": {
      const thread = await threadOf();
      if (!thread) return fail("There is no such open thread.");
      if (!thread.ended) return fail("That thread is still working. Stop it first; you are woken when it has ended.");
      for (const key of thread.keys) {
        const freed = await work(["retry", key, args.change]);
        if (!freed.ok) return fail(freed.error);
      }
      const now = await snapshot("--all");
      const open = new Set([...(now?.people ?? []), ...(now?.work ?? [])].map((row) => row.key));
      const brief = `${thread.brief ?? thread.name}\n\nThe last attempt fell short. ${args.change}${memoryNote(thread, env)}`;
      return start(args.size ?? thread.size ?? "medium", thread.name, brief, thread.keys.filter((key) => open.has(key)), { description: thread.description });
    }
    case "find_threads": {
      if (!recordsOn(env)) return fail(NOT_KEPT);
      const found = findRecords(readRecords(env.COORDINATOR_HOME).threads, args.words);
      if (!found.threads.length) return { ok: true, text: "No old thread matches. Try fewer or other words." };
      return { ok: true, text: JSON.stringify({ threads: found.threads.map(({ record, was }) => shown(record, was, env)), ...(found.more ? { more: found.more } : {}) }) };
    }
    case "resume_thread": {
      if (!recordsOn(env)) return fail(NOT_KEPT);
      const record = currentOf(readRecords(env.COORDINATOR_HOME).threads, args.thread);
      if (!record) return fail("No thread has that id. find_threads lists the old ones.");
      if (!record.endedAt) return fail(`${record.id === args.thread ? "That thread" : `It goes on as ${record.id}, which`} is still working. Send it a message with nudge_thread.`);
      const keys = new Set(Array.isArray(args.keys) ? args.keys.map(String) : []);
      // One not settled yet lets its rows go first, and takes along those still open.
      const held = (await snapshot("--all"))?.threads.find((t) => t.id === record.id);
      if (held) {
        for (const key of held.keys) {
          const freed = await work(["retry", key, args.message]);
          if (!freed.ok) return fail(freed.error);
        }
        const now = await snapshot("--all");
        const open = new Set([...(now?.people ?? []), ...(now?.work ?? [])].map((row) => row.key));
        for (const key of held.keys) if (open.has(key)) keys.add(key);
      }
      const closed = closedFor(record, env);
      const brief = (closed ? `${args.message}\n\nThis continues earlier work by thread ${record.id}, whose conversation you don't have. Its brief was: ${record.brief}\n\nIts result: ${record.result ?? "none; it was cut off"}${record.pr ? `\n\nIts pull request: ${record.pr}` : ""}` : args.message) + memoryNote(held);
      const started = await start(args.size ?? record.size, record.name, brief, [...keys], { description: record.description, resume: closed ? null : record.id });
      if (!started.ok) return started;
      return { ok: true, text: started.text + (closed ? `. It is a new thread with the old brief and result, not the old conversation, because ${closed}.` : `. It is ${record.id} reopened, with its whole conversation.`) };
    }
    case "settle_work": {
      const now = await snapshot("--all");
      const held = now?.threads.find((t) => t.keys.includes(args.key));
      if (held && !held.ended) return fail(`${held.id} is still working on that. Stop it first.`);
      if (args.outcome === "blocked") {
        const joined = held ? null : await joinInstead(now);
        if (joined) return joined;
        const over = await overAlready(args.waits_on, args.which, gh);
        if (over) return fail(over);
      }
      // An ended thread lets the row go first, so a failed or stopped thread's work can be settled too.
      if (held) await work(["retry", args.key, "Let go: " + args.evidence]);
      const claimed = await work(["claim", args.key]);
      if (!claimed.ok) return held ? { ok: true, text: "Settled: that work is no longer on your list." } : fail(claimed.error);
      const result = await work(args.outcome === "blocked"
        ? ["blocked", args.key, args.waits_on ?? "", args.which ?? "", args.deadline ?? (args.waits_on === "date" ? args.which : "") ?? "", args.evidence]
        : ["verified", args.key, (args.outcome === "cancelled" ? "Cancelled: " : "") + args.evidence]);
      if (!result.ok) await work(["retry", args.key, "Not settled: " + args.evidence]);
      return answer(result, args.outcome === "blocked" ? "Recorded as blocked." : "Settled.");
    }
    case "check_pull_request": {
      if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(args.repo ?? "") || !Number.isSafeInteger(args.number) || args.number < 1) return fail("Pass repo as owner/name and the pull request's number.");
      return answer(await gh(["pr", "view", String(args.number), "-R", args.repo, "--json", "title,state,isDraft,mergeStateStatus,mergedAt,url,statusCheckRollup", "-q",
        "{title,state,isDraft,mergeStateStatus,mergedAt,url,checks:([.statusCheckRollup[]|{name:(.name//.context),result:(.conclusion//.state//.status)}]|map(select(.result!=\"SUCCESS\" and .result!=\"SKIPPED\")))}"]));
    }
    default: return fail("There is no such tool.");
  }
}

/** The MCP answer to one JSON-RPC message, or null for a notification. */
export async function respond(message, options) {
  if (message?.id === undefined || message.id === null) return null;
  const reply = (result) => ({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize") return reply({ protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "threads", version: "1" } });
  if (message.method === "ping") return reply({});
  if (message.method === "tools/list") return reply({ tools: TOOLS });
  if (message.method === "tools/call") {
    let result;
    try { result = await callTool(message.params?.name, message.params?.arguments ?? {}, options); } catch { result = { ok: false, text: "That didn't work. Try once more, or leave it for your next wake." }; }
    return reply({ content: [{ type: "text", text: result.text }], isError: !result.ok });
  }
  return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Unknown method" } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = { dir: process.env.COORDINATOR_DIR || "/tmp/botrun" };
  // One call at a time, in order: the ledger is one file, and a reply then a thread must land in that order.
  let last = Promise.resolve();
  createInterface({ input: process.stdin }).on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    last = last.then(() => respond(message, options)).then((answer) => { if (answer) process.stdout.write(JSON.stringify(answer) + "\n"); });
  });
}
