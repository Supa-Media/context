/**
 * Tex's Worker as the gateway's `TEXTING` binding reaches it for a run of Tex in a note or in mail, faked on the wire.
 * Tex's code is not imported here: this stand-in answers the four methods the way the Worker answers them (the NDJSON
 * lines a note run streams, the `{ outcome, answer }` a mail run returns, the run log's reads and appends, and whether
 * a run's node is on), and the model is stood in by `runNoteRun`, a test's own function. Every call the gateway made is
 * kept, by method, so a route test can see what it was asked.
 *
 * The run log is the note's own TexChat object (`noteruns:<workspaceId>:<logKey>`), reached through the `TEX_CHAT`
 * binding the way the gateway reaches any object (`objectByName`), with `POST /note/runs` and `GET /note/runs`.
 */

import { objectByName } from "../../../packages/shared/src/texContract/objectPlace.cjs";

const NODE_IDS = Object.freeze({ note: "noteRun", mail: "mailRun" });
const LOG_PATH = "https://chat/note/runs";
const LOG_NAME_HEADER = "x-note-runs-name";
const LOG_PREFIX = "noteruns:";
/** What a run's log keeps of the words, the calls and the sources. */
const LOG_WORDS = 300;
const LOG_CALLS = 40;
const LOG_SOURCES = 50;
const LIMIT_MESSAGE = "That's today's limit for Tex. Try again tomorrow.";
const UNREACHABLE_MESSAGE = "Tex can't take that just now. Try again in a moment.";
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");

/** The run log's object for one note, or null without the binding. */
function logOf(env, workspaceId, logKey) {
  if (env?.TEX_CHAT === undefined) return null;
  const name = `${LOG_PREFIX}${workspaceId}:${logKey}`;
  return { name, stub: objectByName(env.TEX_CHAT, name) };
}

/** Appends one run to the note's log, as the Worker does; a failure is logged by name only. */
async function appendRun(env, workspaceId, logKey, entry) {
  const log = logOf(env, workspaceId, logKey);
  if (log === null) return;
  await log.stub
    .fetch(new Request(LOG_PATH, { method: "POST", headers: { "content-type": "application/json", [LOG_NAME_HEADER]: log.name }, body: JSON.stringify(entry) }))
    .catch(() => {});
}

/** The node a run answers with: the one the test gives, or an on node. `null` is not wired. */
function nodeFor(node, run) {
  if (node !== undefined) return node;
  return { id: NODE_IDS[run], on: true };
}

/** One NDJSON step line, with only the fields the contract names. */
function stepLine(step) {
  return {
    type: "step",
    id: step.id,
    label: step.label,
    state: step.state,
    ...(Number.isFinite(step.ms) ? { ms: step.ms } : {}),
    ...(typeof step.source === "string" ? { source: step.source } : {}),
  };
}

/** The session a run is handed: the facts the gateway sent, the person's own grant token, and the mail marking. */
function sessionOf(call, { ownRun = false } = {}) {
  const facts = isObject(call.session) ? call.session : {};
  const session = { ...facts, grantToken: call.grantToken, scopes: Array.isArray(facts.scopes) ? [...facts.scopes] : [] };
  if (ownRun) session.egress = { complete: true, texting: false, ownRun: true };
  return session;
}

/** The words a run is told, cut to the caps the route checks (the same caps the Worker applies). */
function wordsOf(call) {
  const anchor = isObject(call.anchor) ? call.anchor : {};
  return {
    workspace: typeof call.context === "string" && call.context !== "" ? call.context : null,
    path: text(call.path, 512),
    noteText: typeof call.noteText === "string" ? call.noteText : "",
    anchor: { text: text(anchor.text, 20_000), before: text(anchor.before, 400), after: text(anchor.after, 400) },
    ask: text(call.ask, 4_000),
    history: (Array.isArray(call.history) ? call.history : []).slice(0, 20).map((line) => ({ who: text(line?.who, 200), body: text(line?.body, 4_000) })),
    pending: typeof call.pending === "string" ? text(call.pending, 20_000) : null,
    audience: text(call.audience, 200),
    noteReadMs: Number.isFinite(call.noteReadMs) ? call.noteReadMs : null,
  };
}

/** The log entry one answered run keeps. */
function logEntry({ result, call, runId, words, started, now, answer }) {
  const sources = Array.isArray(result.sources) ? result.sources : [];
  return {
    runId,
    who: text(call.session?.who, 200) || "someone",
    userId: typeof call.session?.actorUserId === "string" ? call.session.actorUserId : null,
    ask: words.ask.slice(0, LOG_WORDS),
    out: answer.slice(0, LOG_WORDS),
    replaced: typeof result.replace === "string" || (result.changes !== null && typeof result.changes === "object"),
    sources: sources.slice(0, LOG_SOURCES),
    at: started,
    model: typeof result.model === "string" ? result.model : null,
    ms: Number.isFinite(result.ms) ? result.ms : now() - started,
    calls: Array.isArray(result.calls) ? result.calls.slice(0, LOG_CALLS) : [],
    usage: result.usage ?? {},
  };
}

export function texWorkerFor({ env = {}, node, runNoteRun = async () => ({ outcome: "failed" }), now = Date.now, runId } = {}) {
  const calls = [];
  const keep = (method, call) => calls.push({ method, call });
  const makeRunId = runId ?? (() => `nr_${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("")}`);

  return {
    calls,

    /** Whether a run's node is on in Tex's config. */
    async runWired(call) {
      keep("runWired", call);
      return { on: nodeFor(node, call?.run) !== null };
    },

    /** One run of Tex in a note's comments, as NDJSON lines. */
    async noteRun(call) {
      keep("noteRun", call);
      if (!isObject(call) || !isObject(call.target) || !ID.test(call.target.workspaceId ?? "") || typeof call.logKey !== "string") {
        throw new TypeError("a note run names its note's workspace and its log key");
      }
      const id = makeRunId();
      const started = now();
      const words = wordsOf({ ...call, context: call.target.context });
      const cell = isObject(call.cell) && Number.isInteger(call.cell.row) && typeof call.cell.column === "string" ? { row: call.cell.row, column: call.cell.column } : null;
      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const encoder = new TextEncoder();
      let chain = Promise.resolve();
      const send = (line) => {
        chain = chain.then(() => writer.write(encoder.encode(`${JSON.stringify(line)}\n`))).catch(() => {});
      };

      const drive = async () => {
        let result;
        try {
          const useNode = nodeFor(node, "note");
          result = useNode === null
            ? { outcome: "not_wired" }
            : await runNoteRun({
                env,
                controlPlane: null,
                session: sessionOf(call),
                ...words,
                node: useNode,
                thread: text(call.thread, 128),
                cell,
                now: started,
                onStep: (step) => send(stepLine(step)),
              });
        } catch {
          result = { outcome: "failed" };
        }
        const outcome = result?.outcome ?? "failed";
        if (outcome === "answered") {
          const answer = typeof result.answer === "string" ? result.answer : "";
          send({ type: "answer", text: answer });
          if (typeof result.replace === "string") send({ type: "edit", replace: result.replace });
          if (result.changes !== null && typeof result.changes === "object") send({ type: "sheet", changes: result.changes });
          send({ type: "done", runId: id, sources: Array.isArray(result.sources) ? result.sources : [] });
          await chain;
          await appendRun(env, call.target.workspaceId, call.logKey, logEntry({ result, call, runId: id, words, started, now, answer }));
        } else {
          send({ type: "error", message: outcome === "daily_limit" ? LIMIT_MESSAGE : UNREACHABLE_MESSAGE });
        }
        await chain;
        await writer.close().catch(() => {});
      };
      drive().catch(() => writer.abort().catch(() => {}));
      return readable;
    },

    /** A note's run log, newest first, as the object keeps it. */
    async noteRuns(call) {
      keep("noteRuns", call);
      if (!isObject(call) || !ID.test(call.workspaceId ?? "") || typeof call.logKey !== "string") throw new TypeError("a log read names its note's workspace and its log key");
      const log = logOf(env, call.workspaceId, call.logKey);
      if (log === null) return null;
      const answer = await log.stub.fetch(new Request(LOG_PATH, { method: "GET", headers: { [LOG_NAME_HEADER]: log.name } })).catch(() => null);
      if (answer === null || !answer.ok) return null;
      const { runs } = await answer.json();
      return { runs: Array.isArray(runs) ? runs : [] };
    },

    /** One run of Tex in a note's mail, as one of our own runs: `{ outcome, answer }`. */
    async mailRun(call) {
      keep("mailRun", call);
      const useNode = nodeFor(node, "mail");
      if (useNode === null) return { outcome: "not_wired", answer: "" };
      let result;
      try {
        result = await runNoteRun({
          env,
          controlPlane: null,
          session: sessionOf(call, { ownRun: true }),
          ...wordsOf({ ...call, anchor: { text: "", before: "", after: "" }, pending: null }),
          node: useNode,
          cell: null,
          now: now(),
          full: true,
        });
      } catch {
        result = { outcome: "failed" };
      }
      const outcome = typeof result?.outcome === "string" ? result.outcome : "failed";
      return { outcome, answer: outcome === "answered" && typeof result.answer === "string" ? result.answer : "" };
    },
  };
}
