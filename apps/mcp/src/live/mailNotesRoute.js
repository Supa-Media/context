/**
 * `POST /files/mail`: every note with mail in it that the reader may see, for the app's Mail page (the owner,
 * 2026-11-25: "a mail icon underneath the map that opens up in a full page view - and it can show special views for
 * mail to bots, mail to areas, and other regular notes"). Answered by the workspace's object (`workspaceStore/mailIndex.js`)
 * with no control plane on the way, the same road as a folder page's notes (`folderNotesRoute.js`).
 *
 * The answer is `{kind: "mailNotes", notes: [{path, count, joined, last, waiting}], complete}`, newest message first; `last`
 * carries the newest message's sender, recipient and first words, which the reader could read in the note itself.
 * What this route does not serve answers 409 `not_object`: a workspace whose notes are not in its object yet, a reader
 * the object cannot judge. The app then shows mail folders only. A workspace behind on a change answers 503
 * `unavailable`, which the app asks again in seconds.
 *
 * With `{q}` the answer adds `hits`: the lines holding those words, each `{path, at, from, replyTo, text}`, in notes the
 * reader may see (`workspaceStore/mailIndex.js`; Dev2, 2026-11-28: "agent mail needs its own search").
 *
 * With `{read: path}` it is one conversation opened on the Mail page instead: the reader's read of that note's mail is
 * kept, and the answer is `{kind: "mailReads", path, reads: [{name, by, clientName, at}]}`, who has read it and when,
 * for its read receipts (`mail/reads.js`, `workspaceStore/mailReads.js`; Dev, 2026-11-26).
 *
 * With `{ask}` it is one of Agent Mail's reads from the workspace's mail rows (SUPA-292,
 * `workspaceStore/mailRows/reads.js`): `chats { view }`, `threads { chat, closed?, q? }` (or `{ chats }`, up to ten at once),
 * `thread { thread }`, `asks`, `closed`, `search { q }` or `chat { at }` (the chat the note at that path is shown in), each a
 * page of at most 50 with a `next` to pass back. The answer is `{kind: "mailRows", ask, …, people, me, next}`. Where the
 * rows are off it is 409 `not_object`, and the app asks as it did before.
 *
 * Who may see each note is judged twice, as the folder notes route judges it: by the object, which reads and names
 * only what the reader may see, and here again with `canSee` over the rules the session reads.
 */

import { canSee } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { fourMessagesOn } from "../workspaceStore/mailRows/switch.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { normalizePath } from "../notes/paths.js";
import { actorFor, personalNameFor } from "../context/identity.js";
import { handleMailAct } from "./mailActRoute.js";
import { mayEditNote } from "../asks/mayEdit.js";
import { askRowsAhead, takeRowsAhead } from "../mail/rowsAhead.js";
import { askMailRows } from "../mail/rowsRead.js";
import { startLaps, timed } from "./laps.js";
import { labelOwnRequests } from "../asks/interactionHints.js";
import { runAskRulesBehind } from "../asks/ruleRun.js";

export const MAIL_NOTES_PATH = "/files/mail";

const MAX_BODY_BYTES = 1024;

const notServed = () => json({ error: "not_object" }, 409);

const MAX_PATH = 1024;
const MAX_QUERY = 200;
const MAX_HITS = 50;

/** What each read from the rows takes besides `ask`. A bot's reads by a note's path come through its tools, not here. */
const ROW_ASKS = Object.freeze({ chats: ["view", "next"], threads: ["chat", "chats", "closed", "q", "next"], thread: ["thread", "next"], asks: ["next"], closed: ["next"], search: ["q", "next"], chat: ["at"] });

/** What a read is for on the page, in one of these words only: the live timings are kept for each (`agent-mail-speed.md`). */
export function surfaceOf({ ask, view, chats, q }) {
  if (ask === "chats") return view === "team" ? "team" : "inbox";
  if (ask === "threads") return Array.isArray(chats) ? "ahead" : q !== undefined ? "search" : "chat";
  if (ask === "search") return typeof q === "string" && q.trim() !== "" ? "search" : "names";
  return { thread: "thread", asks: "asks", closed: "closed", chat: "page" }[ask] ?? null;
}

/** `{rows: {ask, …}}` for one of those reads, or null for a body that is not one: no other key is let through. */
function rowsAskOf(body, keys) {
  const takes = typeof body.ask === "string" && Object.hasOwn(ROW_ASKS, body.ask) ? ROW_ASKS[body.ask] : null;
  if (takes === null || !keys.every((key) => key === "ask" || takes.includes(key))) return null;
  // No cursor yet is `null` in the page's own state.
  const { next, ...rest } = body;
  return { rows: next === undefined || next === null ? rest : { ...rest, next } };
}

const REFUSED = Object.freeze({ not_served: ["not_object", 409], behind: ["unavailable", 503], failed: ["unavailable", 503], invalid: ["invalid_request", 400], not_found: ["not_found", 404] });

/** Before the store opens: a read from the mail rows goes out beside the open (`mail/rowsAhead.js`); anything else waits. */
export async function askMailAhead(request, session, env) {
  if (request.method !== "POST") return;
  const asked = await askOf(request.clone());
  if (asked?.rows !== undefined) askRowsAhead(session, env, asked.rows);
}

/** One read from the mail rows, for the person this session is. */
async function rowsRead(asked, store, session, laps) {
  const privacy = await loadPrivacyState(store);
  laps.lap("rules");
  if (privacy.error) return json({ error: "unavailable" }, 503);
  const { answer, refused } = await askMailRows(store, actorFor(session), asked, { scope: session.scope, rules: privacy.rules, overrides: privacy.overrides, names: session.grantedGroups }, { again: onceMore, ahead: takeRowsAhead(session), page: true });
  laps.lap("object");
  if (refused !== undefined) return json({ error: REFUSED[refused][0] }, REFUSED[refused][1]);
  // A close is offered only where one would be taken: to whoever may edit the note the thread is in.
  // On the four messages only whoever asked or owes it ends one (`endsFor` in `mailRows/reads.js`).
  if (answer.thread?.may_close === true) answer.thread.may_close = (answer.thread.ends !== null || !fourMessagesOn(store.env)) && mayEditNote(store, session, privacy, answer.thread.note);
  // The reader's standing rules close what they fit behind this answer; the page hears of it as of any close.
  if (asked.ask === "asks") await labelOwnRequests(store, session, answer.you);
  if (asked.ask === "asks") runAskRulesBehind(store, session, { person: session.actorUserId, asks: answer.you });
  return json({ kind: "mailRows", ask: asked.ask, ...answer });
}

/** `{}` for the list, `{read: path}` for one conversation's receipts, or null for anything else. */
async function askOf(request) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES * 2) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) return {};
  if (bytes.byteLength > MAX_BODY_BYTES * 2) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    const keys = Object.keys(body);
    if (keys.length === 0) return {};
    if (Object.hasOwn(body, "ask")) return rowsAskOf(body, keys);
    // `{q}`: Agent Mail's search, its words at most `MAX_QUERY` characters.
    if (keys.length === 1 && keys[0] === "q") return typeof body.q === "string" && body.q.length <= MAX_QUERY && !body.q.includes("\0") ? { q: body.q } : null;
    if (keys.length !== 1 || typeof body.read !== "string" || body.read.length > MAX_PATH || body.read.includes("\0")) return null;
    const path = normalizePath(body.read);
    return path ? { read: path } : null;
  } catch {
    return null;
  }
}

const MAX_READS = 50;

/** One receipt as the app reads it, or null. */
function readOf(read) {
  if (!read || (read.by !== "person" && read.by !== "ai") || typeof read.at !== "string") return null;
  return { name: word(read.name, 64), by: read.by, clientName: word(read.clientName, 120), at: read.at };
}

/** The reader's read of `path` kept, and who has read it: the conversation's receipts. */
async function receipts(path, store, session) {
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mail?.reads !== "function") return notServed();
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  // A note the session's rules hold back answers as a missing one does, before the object is asked anything.
  if (!canSee(path, session.scope, privacy.rules, privacy.overrides, session.grantedGroups)) return json({ error: "not_found" }, 404);
  const { client, judged, settledBehind } = reader;
  const name = personalNameFor(session);
  if (name !== null && typeof session.actorUserId === "string" && session.actorUserId !== "") {
    await client.mail.read({ path, by: "person", reader: `person:${session.actorUserId}`, name, ...judged }).catch(() => null);
  }
  const answer = await onceMore(() => client.mail.reads({ path, ...judged })).catch(() => null);
  if (answer === null) return json({ error: "unavailable" }, 503);
  if (settledBehind(answer) || answer.served !== true) return notServed();
  if (answer.found !== true) return json({ error: "not_found" }, 404);
  const reads = (Array.isArray(answer.reads) ? answer.reads : []).map(readOf).filter((read) => read !== null).slice(0, MAX_READS);
  return json({ kind: "mailReads", path, reads });
}

/** How long to wait before asking the object a second time. */
export const OBJECT_RETRY_MS = 250;

/**
 * A read of the object, asked once more when the first ask throws. Every production deploy restarts each workspace
 * object, and a read caught mid-restart throws ("reset because its code was updated"); the app then showed "Mail is
 * taking longer than usual" for one load that a second ask answers in a tenth of a second (Dev, 2026-11-27, 11:31 PM
 * ET, during a deploy; every load in the next fifteen minutes was served in under a second). Only reads come here.
 */
export async function onceMore(read, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  try {
    return await read();
  } catch {
    await wait(OBJECT_RETRY_MS);
    return await read();
  }
}

const word = (value, max) => (typeof value === "string" && value.length <= max ? value : null);

/** One row as the app reads it, or null for one this build does not pass on. */
function rowOf(row) {
  if (!row || typeof row.path !== "string" || !Number.isFinite(row.count)) return null;
  const joined = Array.isArray(row.joined) ? row.joined.filter((name) => typeof name === "string" && name.length <= 64) : [];
  const last =
    row.last && typeof row.last === "object" && typeof row.last.at === "string" && typeof row.last.from === "string"
      ? { at: row.last.at, from: row.last.from, to: word(row.last.to, 64), used: Number.isFinite(row.last.used) ? row.last.used : null, text: word(row.last.text, 400) ?? "" }
      : null;
  const apps = {};
  if (row.apps && typeof row.apps === "object" && !Array.isArray(row.apps)) {
    for (const name of joined) if (typeof row.apps[name] === "string" && row.apps[name].length <= 40) apps[name] = row.apps[name];
  }
  // The newest ask nobody it went to has answered (`mail.cjs` `openAsk`): who asked whom, and when.
  const waiting =
    row.waiting && typeof row.waiting === "object" && word(row.waiting.at, 64) !== null && word(row.waiting.from, 64) !== null && word(row.waiting.to, 64) !== null
      ? { at: row.waiting.at, from: row.waiting.from, to: row.waiting.to }
      : null;
  const threads = Number.isInteger(row.threads) && row.threads >= 0 ? row.threads : 0;
  return { path: row.path, count: row.count, threads, joined, apps, last, waiting };
}

/**
 * Serves the Mail page's notes for `session` on `store`, the request's own store, and logs how it went: the outcome
 * and how long it took, never a path or a name. Agent Mail went blank for some minutes on 2026-11-27 with nothing in
 * the gateway's logs to say whether the object refused, failed or was slow; this line says which next time.
 */
export async function handleMailNotes(request, store, session, laps = startLaps()) {
  const started = Date.now();
  const response = await serveMailNotes(request, store, session, laps);
  laps.lap("answer");
  if (response.status !== 200) {
    const reason = await response.clone().json().then((body) => (typeof body?.error === "string" ? body.error : null)).catch(() => null);
    console.log(JSON.stringify({ event: "mail_notes", outcome: "refused", status: response.status, reason, ms: Date.now() - started, surface: laps.surface(), parts: laps.parts() }));
  } else {
    console.log(JSON.stringify({ event: "mail_notes", outcome: "served", status: 200, ms: Date.now() - started, surface: laps.surface(), parts: laps.parts() }));
  }
  return timed(response, laps);
}

async function serveMailNotes(request, store, session, laps) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  // What a person does on the page: start, reply, close, rename, seen. It answers null for anything else.
  const acted = await handleMailAct(request, store, session, laps.parts());
  if (acted !== null) {
    laps.of("act");
    return acted;
  }
  const asked = await askOf(request);
  if (asked === null) return json({ error: "invalid_request" }, 400);
  if (asked.rows !== undefined) laps.of(surfaceOf(asked.rows));
  if (asked.rows !== undefined) return rowsRead(asked.rows, store, session, laps);
  if (asked.read !== undefined) return receipts(asked.read, store, session);

  const reader = objectReader(store?.objectReading ?? {});
  // A binding behind on a change is one that will catch up in seconds: asked again, never "not gathered here".
  if (reader === null && store?.objectReading?.behind === true) return json({ error: "unavailable" }, 503);
  if (reader === null || typeof reader.client.facts !== "function") return notServed();
  const { client, judged, settledBehind } = reader;

  const [privacy, answer] = await Promise.all([loadPrivacyState(store), onceMore(() => client.facts({ ask: "mail", ...(asked.q === undefined ? {} : { q: asked.q }), ...judged })).catch(() => null)]);
  // Behind is a change on its way, not a workspace whose mail is not gathered: the app asks again in seconds rather
  // than showing no mail for minutes (Dev, 2026-12-13: "it always randomly does not work").
  if (privacy.error || answer === null || settledBehind(answer)) return json({ error: "unavailable" }, 503);
  if (answer?.served !== true || !Array.isArray(answer.mail)) return notServed();
  const { rules, overrides } = privacy;
  const names = session.grantedGroups;

  const notes = [];
  for (const each of answer.mail) {
    const row = rowOf(each);
    if (row !== null && canSee(row.path, session.scope, rules, overrides, names)) notes.push(row);
  }
  if (asked.q === undefined) return json({ kind: "mailNotes", notes, complete: answer.complete === true && answer.more !== true });
  // A found line is named only in a note this reader may see, judged here as every note is.
  const hits = [];
  for (const hit of Array.isArray(answer.hits) ? answer.hits : []) {
    if (hits.length >= MAX_HITS) break;
    if (!hit || typeof hit.path !== "string" || word(hit.at, 64) === null || word(hit.from, 64) === null) continue;
    if (!canSee(hit.path, session.scope, rules, overrides, names)) continue;
    hits.push({ path: hit.path, at: hit.at, from: hit.from, to: word(hit.to, 64), replyTo: word(hit.replyTo, 64), text: word(hit.text, 400) ?? "" });
  }
  return json({ kind: "mailNotes", notes, complete: answer.complete === true && answer.more !== true, hits });
}
