/**
 * Tex in mail (Dev, 2026-11-27: "Tex in mail should be the same flow as tex in comments I feel, its own mini tex"; its
 * access "should be the same" as a bot's private connection; `docs/decisions/note-mail.md`). A line sent to a person's
 * own Tex on a note's mail wakes their Tex store (`apps/mcp/src/mail/deliver.js`), whose alarm has the texting Worker
 * claim the run with a texting session of theirs (`apps/convex/functions/texMail.ts`) and post it here.
 *
 *  - `POST /tex/mail-run` `{ workspaceId, path, mailboxId }` → `{ outcome, sent }`. The run reads what is new for its
 *    mailbox on the note, answers it the way Tex answers in a note's comments (the note, the mail as the thread, the
 *    person's own Tex chat, their notes, with every tool their own connection has), and sends the answer to whoever
 *    wrote last, from the mailbox's own "tex". Nothing new is `nothing`; the person is not texted.
 *
 * Who may: only the texting client, as the owner of a personal workspace (the session the Worker claimed), for a
 * workspace the person is a live member of, and a mailbox this grant joined as "tex" on that same note. Nothing logged
 * but the event, the outcome and the time: never the mail, the answer or a path.
 *
 * Context's side, here: those checks, the note read, the new lines picked out as the ask, and the answer sent back. The
 * run itself is Tex's, in Tex's Worker, over the `TEXTING` binding (`TexRoutines.mailRun`,
 * Tex's `gateway/agent/noteRunWorker.js`), handed the person's own grant token and the ask as data; each call it
 * makes comes back through Context's door marked as one of our own runs, so the sharing judge refuses every widening
 * (`tools/texTurn.js`; `docs/decisions/texting-assistant/tex-service.md`, "Tex in a note and in mail").
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { newLedger } from "../../../../packages/shared/src/texContract/egressLedger.cjs";
import { readNoteAs, targetOf } from "../../../../packages/shared/src/texContract/noteRunFacts.cjs";
import { readsAs, runWired, sessionFacts, texWorker } from "./noteRunDoor.js";
import { isPositionNotePath, POSITIONS_ROOT, preferFolders } from "../projects/positionPaths.js";
import { positionsFromNotes } from "../projects/positionsFromNotes.js";
import { speakerOf, speakersOf } from "../tools/notes/botCards.js";
import { texSeated } from "../tools/notes/personSeat.js";
import { factProps } from "../tree/facts.js";
import { folderEntries } from "../tree/level.js";
import { withTexSeats } from "../workspaceStore/orgChart.js";

export const MAIL_RUN_PATH = "/tex/mail-run";
/** The texting client (`apps/convex/functions/textLinks.ts` `TEXTS_CLIENT_ID`). */
const TEXTS_CLIENT_ID = "context_texts";
/** Tex's name in mail (`unjoinedName` in `apps/mcp/src/tools/notes/mail.js`). */
const TEX = "tex";
const MAX_BODY_BYTES = 4_000;
const MAX_ID = 128;
const MAX_PATH = 512;
/** The mail lines shown as the thread before the new ones, and the most new ones read as the ask. */
const THREAD_LINES = 20;
const NEW_LINES = 10;
const MAX_LINE = 4_000;
const MAX_ASK = 4_000;
const MAILBOX = /^mb_[a-z0-9]{8,32}$/;
const SILENT = new Set(mail.SILENT_KINDS ?? []);

/**
 * The positions whose asks this person's Tex answers here (SUPA-254): the executive assistant position Tex holds
 * straight under one of theirs, and their own positions while Tex is their assistant. Read from the position notes
 * the run's session reads, as orient's Tex seat line reads them; none when it holds none.
 */
export async function texSeatIds(store) {
  try {
    const listed = (await folderEntries(store, POSITIONS_ROOT, { depth: 1 })).map(({ key }) => key);
    const paths = preferFolders(listed.filter((path) => isPositionNotePath(path)));
    if (paths.length === 0) return [];
    const facts = await factProps(store, paths);
    const notes = paths.map((path) => ({ path, properties: facts?.get(path)?.props?.properties })).filter((note) => note.properties);
    const plain = positionsFromNotes(notes, [], true).positions;
    const seats = withTexSeats(plain);
    const names = new Set(speakersOf(store));
    const mine = seats.filter((seat) => seat.kind === "human" && seat.tex !== true && names.has(String(seat.handle ?? "").toLowerCase()));
    const ids = new Set(mine.flatMap((seat) => [seat.id, ...(seat.aliases ?? [])]));
    const held = seats.filter((seat) => seat.tex === true && mine.some((own) => own.id === seat.parent));
    for (const seat of held) for (const id of [seat.id, ...(seat.aliases ?? [])]) ids.add(id);
    return held.length > 0 || (await texSeated(store, speakerOf(store)).catch(() => false)) ? [...ids] : [];
  } catch {
    return [];
  }
}

const json = (body, status = 200) => Response.json(body, { status });
const text = (value, max, min = 1) => typeof value === "string" && value.length >= min && value.length <= max;
const who = (event) => (event.app ? `${event.from} (${event.app})` : event.from);

/** The texting client, as the owner of a personal workspace. */
function texting(session) {
  return session?.actorClientId === TEXTS_CLIENT_ID && session.workspaceKind === "personal" && session.role === "owner";
}

/**
 * What the run is told, from the note's mail: the lines to "tex" itself since its mailbox last read (from anyone but
 * Tex), as the ask, and the lines before them as the thread. A line to everyone, or to another name, is never Tex's
 * ask (Dev, 2026-11-29: Tex answered asks meant for Grok Bot). `null` when nothing new waits.
 */
export function mailTurn(noteText, readThrough, seats = []) {
  const { events } = mail.parseMail(typeof noteText === "string" ? noteText : "");
  const lines = events.filter((event) => event.kind === "mail");
  // An ask to an executive assistant position this person's Tex holds is Tex's ask too (SUPA-254, seat wake).
  const seatTo = (event) => seats.some((id) => event.to === "role:" + id || (Array.isArray(event.also) && event.also.includes("role:" + id)));
  const after = Number.isFinite(Date.parse(readThrough)) ? Date.parse(readThrough) : -Infinity;
  const fresh = lines
    .filter((event) => Date.parse(event.at) > after && event.from !== TEX && (event.to === TEX || (seats.length > 0 && seatTo(event) && !SILENT.has(event.mailKind))))
    .slice(-NEW_LINES);
  if (fresh.length === 0) return null;
  const first = lines.indexOf(fresh[0]);
  const history = lines
    .slice(0, first)
    .slice(-THREAD_LINES)
    .map((event) => ({ who: who(event).slice(0, 200), body: String(event.text).slice(0, MAX_LINE) }));
  const ask = fresh.map((event) => `${who(event)}: ${event.text}`).join("\n").slice(0, MAX_ASK);
  const last = fresh[fresh.length - 1];
  return { ask, history, to: last.from, newest: last.at };
}

/** `POST /tex/mail-run` (`APP_ROUTES`): one Tex-in-mail run. */
export async function handleMailRun(request, store, session, _path, env, _ctx = null, deps = {}) {
  try {
    return await serveRun(request, store, session, env, deps);
  } catch (error) {
    console.log(JSON.stringify({ event: "mail_run", outcome: "unreachable", error: String(error?.name ?? "error").slice(0, 40) }));
    return json({ outcome: "unreachable" }, 503);
  }
}

async function serveRun(request, store, session, env, deps) {
  if (!texting(session)) return json({ error: "forbidden" }, 403);
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) return json({ error: "too_large" }, 413);
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const { workspaceId, path, mailboxId } = body ?? {};
  if (!text(workspaceId, MAX_ID) || !text(path, MAX_PATH) || !text(mailboxId, 40) || !MAILBOX.test(mailboxId)) return json({ error: "bad_request" }, 400);
  const target = targetOf(session, workspaceId);
  if (target === null) return json({ error: "forbidden" }, 403);
  // The mailbox is this grant's own "tex", on this same note: the control plane answers only the grant that joined it.
  const box = typeof store?.mail?.get === "function" ? await store.mail.get(mailboxId).catch(() => null) : null;
  if (!box || box.name !== TEX || box.workspaceId !== target.workspaceId || box.path !== path) return json({ error: "forbidden" }, 403);
  const tex = deps.texting !== undefined ? deps.texting : texWorker(env, "mailRun");
  if (!(await runWired(tex, "mail"))) return json({ outcome: "not_wired" }, 503);
  if (typeof session.accessToken !== "string" || session.accessToken === "") return json({ error: "forbidden" }, 403);

  // Nobody is behind this run: its whole ask is somebody else's mail line, and a line's `from` comes from the note's
  // Markdown, so it can claim to be the person. Marked as one of our own runs, as a heartbeat, a nightly and a try-it
  // run are, so the sharing judge is given no words and refuses every widening rather than reading the model's
  // `person_said` (`apps/mcp/src/tools/session.js` `judgedGate`). Tex's Worker marks each of its calls the same way.
  const run = { ...session, egress: { ...(session.egress ?? {}), complete: true, ledger: newLedger(), texting: false, ownRun: true } };
  Object.defineProperty(run, "accessToken", { value: session.accessToken, enumerable: false });
  let dispatch = (deps.dispatchFor ?? readsAs)(store, run);
  const readStarted = Date.now();
  const note = await readNoteAs(dispatch, path, target.context);
  if (note === null) return json({ error: "not_readable" }, 404);
  const seats = await texSeatIds(store);
  const turn = mailTurn(note.note, box.readThrough, seats);
  const started = (deps.now ?? Date.now)();
  if (turn === null) {
    console.log(JSON.stringify({ event: "mail_run", outcome: "nothing" }));
    return json({ outcome: "nothing", sent: false });
  }
  // Read through the newest line this run answers, so the next line, and only it, wakes the next run.
  await store.mail.read(mailboxId, turn.newest).catch(() => {});

  let result;
  try {
    result = await tex.mailRun({
      grantToken: session.accessToken,
      session: sessionFacts(session),
      texts: Boolean(store?.texts),
      context: target.context ?? null,
      path,
      noteText: note.note,
      ask: turn.ask,
      history: turn.history,
      audience: note.audience,
      noteReadMs: Date.now() - readStarted,
    });
  } catch (error) {
    result = { outcome: "failed", error: String(error?.name ?? "Error") };
  }
  const outcome = typeof result?.outcome === "string" ? result.outcome : "failed";
  const answer = outcome === "answered" && typeof result.answer === "string" ? result.answer.trim() : "";
  let sent = false;
  if (answer !== "") {
    // From the mailbox's own grant, unjoined, so the line is signed "tex"; `used` is what a line in a mail folder must say.
    const written = await dispatch("write_note", { path, mail: { text: answer, to: turn.to, used: 0 }, ...(target.context ? { context: target.context } : {}) }).catch(() => null);
    sent = written !== null && written?.isError !== true;
  }
  console.log(JSON.stringify({ event: "mail_run", outcome, sent, ms: (deps.now ?? Date.now)() - started }));
  return json({ outcome, sent });
}
