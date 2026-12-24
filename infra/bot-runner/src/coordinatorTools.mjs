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

const text = (description) => ({ type: "string", description });
const THREAD = text("The thread's id, such as t-3.");
const SIZE = { type: "string", enum: ["small", "medium", "large"], description: "small, medium or large: how capable a model the work needs." };
const tool = (name, description, properties, required) => ({ name, description, inputSchema: { type: "object", properties, required, additionalProperties: false } });

export const TOOLS = [
  tool("start_thread", "Start a thread on a task. Pass the keys of the work rows it covers, copied exactly; leave keys out for a task that has no row.",
    { name: text("What a person would call the task, a few words."), brief: text("What done looks like, what is known, limits, and where to reply."), size: SIZE, keys: { type: "array", items: { type: "string" }, description: "Work row keys." } }, ["name", "brief", "size"]),
  tool("nudge_thread", "Send a running thread a message. It reads it at its next step.", { thread: THREAD, message: text("What it should know or do.") }, ["thread", "message"]),
  tool("stop_thread", "Stop a running thread. You are woken when it has ended, with its last words.", { thread: THREAD }, ["thread"]),
  tool("finish_thread", "Settle a thread that ended with its work done.", { thread: THREAD, evidence: text("What proves it: a link, a run, a reply.") }, ["thread", "evidence"]),
  tool("restart_thread", "Start an ended thread's work again in a new thread.", { thread: THREAD, change: text("What was left undone and what to do differently."), size: SIZE }, ["thread", "change"]),
  tool("settle_work", "Settle one work row that has no running thread: done, cancelled (someone entitled to said so), or blocked.",
    { key: text("The row's key, copied exactly."), outcome: { type: "string", enum: ["done", "cancelled", "blocked"] }, evidence: text("What proves it, who cancelled it, or what was tried."), waits_on: text("Blocked: who it waits on."), until: text("Blocked: what would clear it."), deadline: text("Blocked: YYYY-MM-DD.") }, ["key", "outcome", "evidence"]),
  tool("check_work", "Your people, threads and work list as they are now.", {}, []),
  tool("read_report", "An ended thread's whole report.", { thread: THREAD }, ["thread"]),
  tool("check_pull_request", "A pull request's state and checks.", { repo: text("owner/name"), number: { type: "integer" } }, ["repo", "number"]),
];

const run = (program, args, timeout = 30_000) => new Promise((resolve) => {
  execFile(program, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
    resolve({ ok: !error, out: String(stdout).trim(), error: String(stderr).trim().slice(0, 600) || "That didn't work." }));
});

/** One tool call: `{ ok, text }`. `work(args)` and `gh(args)` answer as `run` does. */
export async function callTool(name, args, { dir, work = (list) => run(join(dir, "work"), list), gh = (list) => run("gh", list) }) {
  const fail = (words) => ({ ok: false, text: words });
  const answer = (result, words) => (result.ok ? { ok: true, text: words ?? result.out } : fail(result.error));
  const snapshot = async (...more) => {
    const result = await work(["snapshot", ...more]);
    return result.ok ? JSON.parse(result.out) : null;
  };
  const threadOf = async () => (await snapshot("--all"))?.threads.find((t) => t.id === args.thread) ?? null;
  const start = async (size, title, brief, keys) => {
    const result = await work(["thread", size, title, brief, ...keys]);
    if (!result.ok) return fail(result.error);
    return { ok: true, text: `Started t-${JSON.parse(result.out).dispatched[0]}: ${title}` };
  };
  switch (name) {
    case "start_thread": return start(args.size, args.name, args.brief, Array.isArray(args.keys) ? args.keys.map(String) : []);
    case "nudge_thread": return answer(await work(["nudge", args.thread, args.message]), "Sent. It reads it at its next step.");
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
      const brief = `${thread.brief ?? thread.name}\n\nThe last attempt fell short. ${args.change}`;
      return start(args.size ?? thread.size ?? "medium", thread.name, brief, thread.keys.filter((key) => open.has(key)));
    }
    case "settle_work": {
      const held = (await snapshot("--all"))?.threads.find((t) => t.keys.includes(args.key));
      if (held && !held.ended) return fail(`${held.id} is still working on that. Stop it first.`);
      // An ended thread lets the row go first, so a failed or stopped thread's work can be settled too.
      if (held) await work(["retry", args.key, "Let go: " + args.evidence]);
      const claimed = await work(["claim", args.key]);
      if (!claimed.ok) return held ? { ok: true, text: "Settled: that work is no longer on your list." } : fail(claimed.error);
      const result = await work(args.outcome === "blocked"
        ? ["blocked", args.key, args.waits_on ?? "", args.until ?? "", args.deadline ?? "", args.evidence]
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
