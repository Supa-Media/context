/**
 * Tex in a note's comments (`docs/decisions/texting-assistant/...`, D1 section 3): a run the person asks from a
 * highlight or with ⌘L, answered by Tex as the person, with their own access. Context's side: who
 * may ask, the note read as them, and the run asked of Tex's own Worker
 * (`docs/decisions/texting-assistant/tex-service.md`, "Tex in a note and in mail").
 *
 *  - `POST /tex/note-run` → a streamed `application/x-ndjson` answer: `{type:"step", id, label, state, ms?, source?}` as
 *    the run works, then `{type:"answer", text}`, `{type:"edit", replace}` when Tex suggests a new text for the anchor,
 *    `{type:"sheet", changes}` when a thread on a sheet's cell (`cell: { row, column }` in the body) changes the sheet,
 *    and `{type:"done", runId, sources}`. A run that does not answer ends in one `{type:"error", message}` line.
 *    Refusals before the stream are JSON `{error}`: 400 for a body, 403 for a workspace the person is not in, 404 for a
 *    note they cannot read, 503 while the `noteRun` step is not wired.
 *  - `GET /tex/note-runs?workspace=&path=` (noteId may be sent, and is ignored) → `{ runs: [{ runId, who, ask, out, sources, at, private }] }`, the
 *    note's runs newest first, for a person who can read the note. A run someone else made shows only the note's own
 *    source; the asker's own runs show every source, and `private` says when one of them is not this note.
 *
 * Who may: only the console's own client (`context_console`) for the owner of a personal workspace, as
 * `appChatDoor.js` checks it. The workspace named in the body is one the person is a live member of (`session.workspaces`,
 * the control plane's set), or refused; the note is read through the person's own dispatch, so every refusal the tools
 * give is the one this answers. The run never writes the person's 1:1 chat. It writes notes and acts as Tex in
 * chat does (Dev2, 2026-12-30), through the person's own tools and only as part of the turn opened here for this ask
 * (`tools/noteRunTurn.js`); its edit at the highlighted words still goes back to the app, which writes it.
 *
 * The run itself is Tex's, in Tex's Worker, over the `TEXTING` binding (`TexRoutines.noteRun`,
 * Tex's `gateway/agent/noteRunWorker.js`): handed the person's own grant token, the one this request came with,
 * and what was checked here as data. Its stream is piped out unchanged. Every call it makes, a model round included,
 * comes back through Context's door on that token. The run log lives in the note's own `TexChat` object, which Tex's
 * Worker holds, so it is read there too (`TexRoutines.noteRuns`) and filtered here for whoever reads it.
 *
 * Every answer, a refusal included, carries the gateway's open CORS header. Nothing logged but the event, the outcome
 * and the time: never the ask, the answer, a path or a source.
 */

import { callToolForSession } from "../tools/session.js";
import { openNoteRunTurn } from "../tools/noteRunTurn.js";
import { personalNameFor } from "../../../../packages/shared/src/texContract/identity.cjs";
import { newLedger } from "../../../../packages/shared/src/texContract/egressLedger.cjs";
import { logKeyOf, parseRunBody, readNoteAs, targetOf } from "../../../../packages/shared/src/texContract/noteRunFacts.cjs";

export const NOTE_RUN_PATH = "/tex/note-run";
export const NOTE_RUNS_READ_PATH = "/tex/note-runs";
/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
const MAX_BODY_BYTES = 200_000;
const MAX_ID = 128;
const MAX_PATH = 512;
const UNREACHABLE_MESSAGE = "Tex can't take that just now. Try again in a moment.";
const NOT_READABLE_MESSAGE = "That note can't be read with your access. Open a note you can see, then ask again.";
const NOT_WIRED_MESSAGE = "Tex in notes isn't on yet. Ask Tex from its chat for now, then try here again later.";

const json = (body, status = 200) => Response.json(body, { status });
const refuse = (status, error) => json({ error }, status);
const text = (value, max, min = 0) => typeof value === "string" && value.length >= min && value.length <= max;

/** Every answer carries the gateway's open CORS header (as `appChatDoor.js`): the console is another origin. */
function cors(response) {
  const out = new Response(response.body, response);
  out.headers.set("Access-Control-Allow-Origin", "*");
  return out;
}

/** Only the console's own client, for the owner of a personal workspace. */
function ownerOf(session) {
  return session?.actorClientId === CONSOLE_CLIENT_ID && session.workspaceKind === "personal" && session.role === "owner";
}

/**
 * The person's own tools, as `session` (`callToolForSession`, every gate a client's call meets), on a ledger of the
 * read's own: what a route reads for a run never marks the person's turn, as Tex's own reads never did.
 */
export function readsAs(store, session) {
  const own = { ...session, egress: { ...(session.egress ?? {}), ledger: newLedger() } };
  Object.defineProperty(own, "accessToken", { value: session.accessToken, enumerable: false });
  return (name, args) => callToolForSession({ name, arguments: args }, store, own);
}

/**
 * Tex's Worker over the gateway's `TEXTING` binding, when it has the run methods; null without it. Only staging binds
 * `NOTE_RUNS`, and then it is the one asked: a run calls back into the gateway that started it, and staging's `TEXTING`
 * is bound to production's gateway, which refuses staging's grants (`wrangler.toml`, env staging).
 */
export function texWorker(env, method) {
  const worker = env?.NOTE_RUNS ?? env?.TEXTING;
  return typeof worker?.[method] === "function" && typeof worker.runWired === "function" ? worker : null;
}

/** Whether Tex's config has `run` ("note" or "mail") on, as Tex's Worker answers it; false without the Worker. */
export async function runWired(tex, run) {
  if (tex === null) return false;
  return (await tex.runWired({ run }))?.on === true;
}

/**
 * The facts of the person's session a run reads, as data: never the session itself, and the token apart from them.
 * `who` is how the run log names them.
 */
export function sessionFacts(session) {
  return {
    workspaceId: session.workspaceId,
    actorUserId: typeof session.actorUserId === "string" ? session.actorUserId : null,
    actorClientId: session.actorClientId,
    grantId: typeof session.grantId === "string" ? session.grantId : null,
    scopes: Array.isArray(session.scopes) ? [...session.scopes] : [],
    who: personalNameFor(session) ?? "someone",
  };
}

/** The request's own grant token, the one Tex's Worker acts with; null when the session carries none. */
function grantTokenOf(session) {
  return typeof session?.accessToken === "string" && session.accessToken !== "" ? session.accessToken : null;
}

/** The route's dependencies. Tests replace them; the Worker takes the defaults. */
function dependencies(env, deps) {
  return {
    dispatchFor: deps.dispatchFor ?? ((store, session) => readsAs(store, session)),
    texting: deps.texting !== undefined ? deps.texting : texWorker(env, "noteRun"),
  };
}

/** `POST /tex/note-run` (`APP_ROUTES`): the run's answer, streamed. Every answer carries the CORS header. */
export async function handleNoteRun(request, store, session, _path, env, _ctx = null, deps = {}) {
  try {
    return cors(await serveRun(request, store, session, env, deps));
  } catch (error) {
    console.log(JSON.stringify({ event: "note_run", outcome: "unreachable", error: String(error?.name ?? "error").slice(0, 40) }));
    return cors(refuse(503, UNREACHABLE_MESSAGE));
  }
}

async function serveRun(request, store, session, env, deps) {
  if (!ownerOf(session)) return refuse(403, "forbidden");
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return refuse(413, "The request is too large. Send a shorter note thread, then try again.");
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) return refuse(413, "The request is too large. Send a shorter note thread, then try again.");
  let raw;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return refuse(400, "The request is not JSON. Send a JSON object, then try again.");
  }
  const parsed = parseRunBody(raw);
  if (parsed.error) return refuse(400, parsed.error);
  const target = targetOf(session, parsed.workspace);
  if (target === null) return refuse(403, "forbidden");
  const wired = dependencies(env, deps);
  if (!(await runWired(wired.texting, "note"))) return refuse(503, NOT_WIRED_MESSAGE);
  const grantToken = grantTokenOf(session);
  if (grantToken === null) return refuse(403, "forbidden");

  const readStarted = Date.now();
  const note = await readNoteAs(wired.dispatchFor(store, session), parsed.path, target.context);
  const noteReadMs = Date.now() - readStarted;
  if (note === null) return refuse(404, NOT_READABLE_MESSAGE);

  // The turn the run's writes are part of, opened here with the person's own ask (`tools/noteRunTurn.js`). Without one
  // (it could not be kept) the run only reads.
  const turn = await openNoteRunTurn(store, session, parsed.ask, { path: parsed.path, note: note.note });

  const lines = await wired.texting.noteRun({
    grantToken,
    session: sessionFacts(session),
    texts: Boolean(store?.texts),
    target: { workspaceId: target.workspaceId, context: target.context ?? null },
    logKey: await logKeyOf(note, parsed.path),
    path: parsed.path,
    noteText: note.note,
    audience: note.audience,
    noteReadMs,
    anchor: parsed.anchor,
    ask: parsed.ask,
    history: parsed.history,
    pending: parsed.pending,
    thread: parsed.thread,
    cell: parsed.cell,
    ...(turn === null ? {} : { turn }),
  });
  return new Response(lines, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}

/** `GET /tex/note-runs` (`APP_ROUTES`): the note's runs for a person who can read it. */
export async function handleNoteRuns(request, store, session, _path, env, _ctx = null, deps = {}) {
  try {
    return cors(await serveRuns(request, store, session, env, deps));
  } catch (error) {
    console.log(JSON.stringify({ event: "note_runs", outcome: "unreachable", error: String(error?.name ?? "error").slice(0, 40) }));
    return cors(refuse(503, UNREACHABLE_MESSAGE));
  }
}

/** The note's log as Tex's Worker keeps it: its runs, or null when it cannot be read (or there is no Worker). */
async function listedRuns(env, deps, workspaceId, logKey) {
  const tex = deps.texting !== undefined ? deps.texting : texWorker(env, "noteRuns");
  if (tex === null || typeof tex?.noteRuns !== "function") return null;
  const answer = await tex.noteRuns({ workspaceId, logKey });
  return Array.isArray(answer?.runs) ? answer.runs : null;
}

async function serveRuns(request, store, session, env, deps) {
  if (!ownerOf(session)) return refuse(403, "forbidden");
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const params = new URL(request.url).searchParams;
  const workspace = params.get("workspace") ?? "";
  const noteId = params.get("noteId") ?? "";
  const path = params.get("path") ?? "";
  if (!text(workspace, MAX_ID, 1) || !text(noteId, MAX_ID) || !text(path, MAX_PATH, 1)) {
    return refuse(400, "workspace or path is missing. Send both to name the note, then try again.");
  }
  const target = targetOf(session, workspace);
  if (target === null) return refuse(403, "forbidden");
  const note = await readNoteAs(dependencies(env, deps).dispatchFor(store, session), path, target.context);
  if (note === null) return refuse(404, NOT_READABLE_MESSAGE);
  const listed = await listedRuns(env, deps, target.workspaceId, await logKeyOf(note, path));
  if (listed === null) return refuse(503, UNREACHABLE_MESSAGE);
  const own = (run) => typeof run.userId === "string" && run.userId === session.actorUserId;
  const isNote = (source) => (typeof source === "string" ? source : typeof source?.path === "string" ? source.path : null) === path;
  const runs = listed.map((run) => {
    const mine = own(run);
    const sources = mine ? run.sources : (run.sources ?? []).filter(isNote);
    return {
      runId: run.runId,
      who: run.who,
      ask: run.ask,
      out: run.out,
      sources,
      at: run.at,
      private: mine && (run.sources ?? []).some((source) => !isNote(source)),
    };
  });
  return json({ runs });
}
