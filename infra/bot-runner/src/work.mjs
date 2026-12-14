#!/usr/bin/env node
// Runs inside the per-bot container, serialized by flock. No note bodies or
// credentials are persisted. State lasts for this run, including its helpers.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
const key = (task) => task.id + ":" + task.version;
const read = (file) => JSON.parse(readFileSync(file, "utf8"));

/** A failed page or changed snapshot must never turn into an empty workload. */
export async function refresh(call, previous = {}) {
  const tasks = new Map();
  const pages = new Set();
  let page = await call(previous.snapshot ? { workSnapshot: previous.snapshot } : {});
  if (page.unchanged && previous.snapshot && previous.snapshot === page.snapshot) return previous;
  const { snapshot, total } = page;
  if (!snapshot || !Number.isSafeInteger(total)) throw Error("Missing work snapshot");
  for (;;) {
    if (page.snapshot !== snapshot || page.total !== total || !Array.isArray(page.tasks)) throw Error("Work changed");
    for (const task of page.tasks) {
      if (!task.id || !task.version || !["actionable", "review", "info", "waiting"].includes(task.disposition)) throw Error("Invalid task");
      tasks.set(key(task), task);
    }
    if (!page.nextPage) break;
    if (!page.tasks.length || tasks.size >= total || pages.has(page.nextPage)) throw Error("Invalid work page");
    pages.add(page.nextPage);
    page = await call({ workPage: page.nextPage });
  }
  if (tasks.size !== total) throw Error("Incomplete work snapshot");
  return { snapshot, tasks: Array.from(tasks.values()) };
}

export async function orient(url, bot, fields, request = fetch) {
  const response = await request(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    // The same external intercept as the harness supplies the bound grant.
    headers: { Authorization: "Bearer placeholder-injected", "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "orient", arguments: { for: bot, check: true, work: true, ...fields } },
    }),
  });
  if (!response.ok) throw Error("Check-in failed");
  const { result } = await response.json();
  if (result?.isError || !result?.content?.[0]?.text) throw Error("Check-in unavailable");
  return JSON.parse(result.content[0].text.split("\n")[0]);
}

function ordered(state) {
  const rank = (t) => (t.urgent || t.urgency === "urgent" ? -1 : /^p[0-4]$/i.test(t.priority) ? Number(t.priority[1]) : 5);
  const active = [...state.view.tasks, ...Object.values(state.forms)].filter((t) => ["actionable", "review"].includes(t.disposition));
  return active
    .filter((t) => !["verified", "blocked"].includes(state.jobs[key(t)]?.status))
    .sort((a, b) => rank(a) - rank(b) || (a.due ?? Infinity) - (b.due ?? Infinity) || (a.at ?? 0) - (b.at ?? 0));
}

export async function work(dir, call, [action, id, ...words]) {
  const file = join(dir, "tasks.json");
  const resume = join(dir, "continue");
  const state = existsSync(file) ? read(file) : { jobs: {}, forms: {}, urgent: [] };
  const inbox = join(dir, "inbox");
  const save = () => {
    writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
    renameSync(file + ".tmp", file);
  };
  if (action === "wait") {
    const until = Date.now() + 30000;
    while (!readdirSync(inbox).some((n) => n.endsWith(".json")) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 1000));
    return readdirSync(inbox).some((n) => n.endsWith(".json")) ? "refresh" : "quiet";
  }
  if (["start", "refresh", "end"].includes(action)) {
    writeFileSync(resume, "");
    const names = readdirSync(inbox).filter((n) => n.endsWith(".json"));
    // Only consume signals seen before this read. A late arrival stays in the inbox.
    state.view = await refresh(call, state.view);
    for (const name of names) {
      const signal = read(join(inbox, name));
      if (signal.urgency === "urgent") state.urgent.push(signal);
      // Forms have no durable inbox row yet. Keep the delivery as a separate task.
      if (signal.type === "form") {
        const id = hash(signal);
        state.forms[id] = { id, version: hash(signal), kind: "form", disposition: "actionable", note: signal.note, form: signal.form };
      }
    }
    for (const t of [...state.view.tasks, ...Object.values(state.forms)]) {
      if (state.urgent.some((s) => s.note && s.note === t.note && (!s.thread || s.thread === t.thread))) t.urgent = true;
    }
    save();
    for (const name of names) {
      const signal = read(join(inbox, name));
      if (signal.type === "form" && state.jobs[key(state.forms[hash(signal)])]?.status !== "verified") continue;
      renameSync(join(inbox, name), join(dir, "taken", name));
    }
    if (action === "end" || action === "start") {
      const pending = ordered(state).length || Object.values(state.jobs).some((j) => j.status === "claimed");
      if (!pending) rmSync(resume, { force: true });
      return pending ? "pending" : "idle";
    }
  }
  const pending = ordered(state);
  const task = pending.find((t) => key(t) === id);
  if (action === "claim") {
    if (!task || Object.entries(state.jobs).some(([k, j]) => k.startsWith(task.id + ":") && j.status === "claimed")) throw Error("Unavailable");
    state.jobs[id] = { status: "claimed" };
    save();
    return task;
  }
  if (["verified", "blocked", "retry"].includes(action)) {
    if (state.jobs[id]?.status !== "claimed") throw Error("No claim");
    const evidence = words.join(" ").trim();
    if (evidence.length < 8 || /^(acknowledged|received|will do|on it|accepted|noted|done)\W*$/i.test(evidence)) throw Error("Evidence required");
    state.jobs[id] = { status: action, evidence: hash(evidence) };
    save();
    return action;
  }
  if (!["list", "refresh"].includes(action)) throw Error("Unknown command");
  return pending.filter((t) => state.jobs[key(t)]?.status !== "claimed").map((t) => ({ ...t, claim: key(t) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dir = "/tmp/run";
    const { url } = read(dir + "/mcp.json").mcpServers.context;
    const result = await work(dir, (fields) => orient(url, process.env.INBOX_BOT, fields), process.argv.slice(2));
    console.log(typeof result === "string" ? result : JSON.stringify(result));
  } catch {
    console.error("Inbox check or claim failed. Refresh before continuing.");
    process.exitCode = 1;
  }
}
