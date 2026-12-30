/**
 * `tex_turn`: A TURN'S EGRESS LEDGER, KEPT ON CONTEXT'S SIDE ACROSS TEX'S CALLS OVER ITS MCP DOOR.
 *
 * In-process, Tex's turn hands the gateway's dispatcher one `session.egress` for the whole turn: its ledger (whether
 * the turn took in anything from outside, the asks and the offer it raised: `privacy/egress.js`) and `complete`, which
 * an own run (a mail run, a nightly, a heartbeat, a try-it run: nobody behind it) sets so the sharing judge is given no
 * words and refuses every widening (`session.js` `judgedGate`). Over the `TexMcp` binding every call resolves a fresh
 * session from its token (`http/texMcpDoor.js`), so both would be lost between calls, and a later write or send would
 * be judged as if the turn had read nothing. This file keeps them, on Context's side, per turn:
 *
 *   - The turn is named by `_meta.turn` on each call: the texting Worker's turn name, or one minted here
 *     (`tex_turn` op `open`, through the Tex service's door). Tex sends a name and nothing else of the ledger; it never
 *     reads the ledger back.
 *   - A turn is bound to the grant that first named it (person, grant, workspace). A call on any other grant naming it
 *     is refused, not handed a fresh ledger: an empty ledger under somebody else's name would let a second caller
 *     overwrite, or race, the first one's marks, and a refusal tells the caller its name is wrong.
 *   - Only narrowing travels in `_meta`: `ownRun: true` sets `complete` for the turn, for good. Nothing a call says
 *     unsets it or clears a mark; any other `_meta` key (words, a judge's answer, `complete: false`) is never read.
 *   - Kept in the person's own object (`.context/agent/turns/egress/<turn>.json`, `store/texRouting.js` sends
 *     `.context/agent/` there), never the bucket or the control plane, for thirty minutes past the turn's last call;
 *     `pruneTurns` (`agent/loggedTurn.js`) deletes what is left after two days. An expired turn of the same grant
 *     starts again, as each in-process run starts a fresh ledger.
 *   - Saved after the call by merging: every field only grows (a mark set, an ask added), so two calls of one turn
 *     that ran side by side both keep their marks, with a conditional write retried on a race.
 *   - The person's words for the turn (`tools/texTurnWords.js`; an app chat's, `tools/appSends.js`) are handed over once, by the inbound handoff, in
 *     `tex_turn` op `open` with `words`, before any call of the turn: a name already kept (opened, or named by a call)
 *     is refused. They are the sharing judge's words for every call of the turn (`session.egress.turn`), and a turn
 *     with none gives the judge none, so it refuses every widening: `person_said` and `_meta` are never its words.
 *   - What the turn may send out (`texting`, `group`, `liked`: `tools/texTurnMarks.js`) is set on every call from the
 *     grant, the control plane's answer for the call's own token (kept in the record after the first) and the kept
 *     words' tapback, never from the call; what a call spent of them (the 👍'd words, the shown copy's hand-back) is
 *     kept as a mark that only grows.
 *   - The chat's last turns are read by Context from the chat's own ledger when the handoff keeps the words, and kept
 *     beside them (`tools/texTurnHistory.js`): the judge reads the words after what the chat was told last, the Mail
 *     checker reads both (`tools/doorMailChecker.js`), and a typed yes takes Tex's last offer from them
 *     (`tools/texTurnYes.js`). Neither the handoff nor any call can send them.
 */

import { newLedger } from "../privacy/egress.js";
import { toolError } from "./results.js";
import { appWords, MAX_TURN_WORDS, senderOfTurn, wordsOf } from "./texTurnWords.js";
import { chatHistoryFor } from "./texTurnHistory.js";
import { keptTurns } from "../../../../packages/shared/src/texContract/turnWords.cjs";
import { typedYesMarks } from "./texTurnYes.js";
import { claimAppSends } from "./appSends.js";
import { routineFromPath } from "../../../../packages/shared/src/routines.cjs";
import { chatPeopleOf, goneAsks, groupOf, marksFor, spentOf, tappedOf } from "./texTurnMarks.js";

export const TEX_TURN_TOOL = "tex_turn";
/** The texting Worker's turn names (`agent/steer.js` `TURN`), and the ones minted here. */
export const TURN_NAME = /^[A-Za-z0-9_-]{8,64}$/;
export const TURN_PREFIX = ".context/agent/turns/egress/";
/** How long a turn's ledger outlives its last call. A texting token lasts fifteen minutes. */
export const TURN_TTL_MS = 30 * 60_000;
/** A routine's own connection (`functions/lib/routines/model.ts`): the one grant a turn may be opened as a routine's run on. */
export const ROUTINES_CLIENT_ID = "context_routines";
const MAX_ROUTINE_PATH = 1024;
const MAX_ASKED = 50;
const MAX_FIELD = 200;
const SAVE_TRIES = 4;

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const field = (value) => (typeof value === "string" ? value.slice(0, MAX_FIELD) : undefined);
export const keyOf = (turn) => `${TURN_PREFIX}${turn}.json`;

/** Who a turn belongs to: the grant, its person and its workspace. Null when the session cannot say, so nothing is kept. */
export function ownerOf(session) {
  const owner = { user: session?.actorUserId, grant: session?.grantId, workspace: session?.workspaceId };
  return Object.values(owner).every((value) => typeof value === "string" && value !== "") ? owner : null;
}

export const sameOwner = (a, b) => a?.user === b.user && a?.grant === b.grant && a?.workspace === b.workspace;

/** What `_meta` may say about the turn: its name, and `ownRun` true. Nothing else is read. */
export function turnMetaOf(meta) {
  const m = meta !== null && typeof meta === "object" && !Array.isArray(meta) ? meta : {};
  const named = m.turn !== undefined && m.turn !== null;
  return { turn: named ? m.turn : null, ownRun: m.ownRun === true, named, valid: !named || (typeof m.turn === "string" && TURN_NAME.test(m.turn)) };
}

/** The marks of a ledger, as kept: booleans, and each ask's id, tool and key, nothing of its copy. */
export function marksOf(ledger) {
  const asked = (Array.isArray(ledger?.asked) ? ledger.asked : [])
    .filter((ask) => ask !== null && typeof ask === "object" && typeof ask.id === "string")
    .slice(0, MAX_ASKED)
    .map((ask) => ({ id: field(ask.id), tool: field(ask.tool), key: field(ask.key) }));
  const offered = ledger?.offered ? { who: field(ledger.offered.who), tool: field(ledger.offered.tool) } : null;
  return { untrusted: ledger?.untrusted === true, outside: ledger?.outside === true, asked, offered };
}

/** Two records' marks together: each only grows. */
function merged(a, b) {
  const asked = [...a.ledger.asked];
  for (const ask of b.ledger.asked) if (!asked.some((kept) => kept.id === ask.id)) asked.push(ask);
  return {
    complete: a.complete === true || b.complete === true,
    ledger: {
      untrusted: a.ledger.untrusted || b.ledger.untrusted,
      outside: a.ledger.outside || b.ledger.outside,
      asked: asked.slice(0, MAX_ASKED),
      offered: a.ledger.offered ?? b.ledger.offered ?? null,
    },
  };
}

/** The record at `key` and its etag, `{ record: null }` when there is none; throws when the store cannot answer. */
export async function readRecord(store, key) {
  const object = await store.get(key);
  if (object === null || object === undefined) return { record: null, etag: null };
  let record = null;
  try {
    record = JSON.parse(await object.text());
  } catch {
    record = null;
  }
  return { record: record !== null && typeof record === "object" && !Array.isArray(record) ? record : { broken: true }, etag: object.etag ?? null };
}

const unreachable = () => toolError("This turn's record could not be reached, so nothing ran. Try again in a moment.");
/** A call that ran but whose marks could not be kept: its answer is withheld, so nothing it read reaches the turn unmarked. */
export const unkept = () => toolError("This call ran, but its turn's record could not be kept, so its answer is withheld. Read back what it changed before you call it again.");
const notYours = () => toolError("This turn belongs to another grant, so nothing ran. Call tex_turn with op open for a turn of your own, then try again with it.");

/**
 * The turn `meta` names, opened for this session's call: `{ egress, save }` to hand the dispatcher and keep after, or
 * `{ refused }`, an error result, or null when the call names no turn and asks nothing of it (it runs as it always
 * did). `ownRun` alone, with no turn, narrows that one call.
 */
export async function openTurnFor(store, session, meta, { now = Date.now(), door = {} } = {}) {
  const { turn, ownRun, named, valid } = turnMetaOf(meta);
  if (!named) return ownRun ? { egress: { complete: true, ledger: newLedger() }, save: async () => {} } : null;
  if (!valid) return { refused: toolError("_meta.turn is a turn name of 8 to 64 letters, digits, - or _. Call tex_turn with op open for one, then try again.") };
  const owner = ownerOf(session);
  if (owner === null) return { refused: notYours() };
  const key = keyOf(turn);
  let found;
  try {
    found = await readRecord(store, key);
  } catch {
    return { refused: unreachable() };
  }
  if (found.record !== null && (found.record.broken === true || !sameOwner(found.record.owner, owner))) return { refused: notYours() };
  const live = found.record !== null && Number(found.record.expires) > now;
  const kept = live ? { complete: found.record.complete === true, ledger: marksOf(found.record.ledger) } : { complete: false, ledger: marksOf(newLedger()) };
  // An ask that no longer waits is off the turn's ledger, as in-process (`texTurnMarks.js` `goneAsks`).
  const gone = await goneAsks(store, session, kept.ledger.asked);
  const egress = { complete: kept.complete || ownRun, ledger: { ...newLedger(), ...kept.ledger, asked: kept.ledger.asked.filter((ask) => !gone.has(ask.id)) } };
  if (egress.ledger.offered === null) delete egress.ledger.offered;
  // The routine this turn runs, as Context checked it when the turn was opened (`routineOf`): a routine's own grant only.
  const routine = live ? routineOf(found.record, session) : null;
  if (routine !== null) egress.routine = routine;
  // The judge's words: the ones the handoff kept for this turn, and nothing else (`judgedGate` reads no `person_said` then).
  const said = live ? keptWords(found.record) : null;
  // A routine's run is judged on its note's own body, as `/agent` hands it (`readTheHistory.js`, `{ note: routine.body }`):
  // Context's own read of the note when the turn was opened, never anything a call sends.
  const note = routine !== null && typeof found.record.note === "string" ? found.record.note : null;
  // The chat's last turns the handoff kept beside the words, and a 👍's tapped text (`texTurnHistory.js`, `texTurnMarks.js`).
  egress.turn = note !== null ? { note } : said === null ? { note: "" } : { history: keptHistory(found.record), question: said, ...(live && keptTapped(found.record) !== null ? { tapped: keptTapped(found.record) } : {}) };
  // What the turn may send out, from Context's own records (`texTurnMarks.js`): the group the record kept, or the
  // control plane's answer for this token, and the kept words' tapback.
  const group = (live ? groupOf(found.record.group) : null) ?? (await chatPeopleOf(session, door));
  const spent = live ? spentOf(null, found.record.spent) : spentOf(null);
  Object.assign(egress, marksFor(session, { complete: egress.complete, group, tapped: live ? keptTapped(found.record) : null, spent }));
  // A typed yes and the offer it answers, read from the same kept words and turns (`texTurnYes.js`).
  Object.assign(egress, typedYesMarks(egress, { spent }));
  // A streamed batch (`texMcpBatch.js`) saves only when what it would write changed: `kept` is what the record holds now,
  // `state()` what this turn would write. The first save writes over the record as opened; a later one reads it again.
  let opened = found;
  const save = async () => {
    await saveTurn(store, key, owner, egress, { opened, group, spent, gone });
    opened = null;
  };
  const keptState = live ? stateOf(kept0(found.record), spentOf(null, found.record.spent)) : null;
  return { egress, save, kept: keptState, state: () => stateOf({ complete: egress.complete === true, ledger: marksOf(egress.ledger) }, spentOf(egress, spent)) };
}

/** What a turn's record keeps of its marks, as one string to compare. */
const stateOf = (marks, spent) => JSON.stringify([marks.complete === true, marksOf(marks.ledger), spent.liked === true, spent.reshown === true]);
const kept0 = (record) => ({ complete: record.complete === true, ledger: record.ledger });

/** The routine a record was opened for, on a routine's own grant, or null. */
const routineOf = (record, session) => (session?.actorClientId === ROUTINES_CLIENT_ID && typeof record?.routine === "string" && record.routine !== "" ? record.routine : null);

/** The person's words a record keeps, or null. */
const keptWords = (record) => (typeof record?.words?.text === "string" ? record.words.text : null);

/** The tapback a record's words keep (`texTurnMarks.js`), or null. */
const keptTapped = (record) => (typeof record?.words?.text === "string" ? (tappedOf(record.words.tapped).tapped ?? null) : null);

/** The chat's last turns the handoff kept with the words, read from the chat's ledger (`texTurnHistory.js`). */
const keptHistory = (record) => keptTurns(record?.words?.history);

/**
 * Keep what this call marked, merged with what any other call of the turn kept meanwhile. Throws when it cannot.
 *
 * `opened` is the record as this call's open read it: the first try writes over that one (its etag), so a call reads
 * the record once, and a race with another call of the turn fails the conditional write and reads again. A call that
 * added nothing to a live record writes nothing, unless the record has less than half its time to live left: a turn
 * of many calls over the door (Tex's Worker makes one for every read) spent a read and a write on each, before its
 * model, when only a mark or an ask ever changes it (the warm-text budget, held on the Worker's road by `agentWarmBudgetWorker.test.mjs`). The record still outlives the turn's
 * last call by at least half of `TURN_TTL_MS`, longer than the grant's own token lasts. A call that kept a new group, spent a mark or dropped an ask
 * that no longer waits always writes (`texTurnMarks.js`).
 */
async function saveTurn(store, key, owner, egress, { opened = null, group = null, spent = {}, gone = new Set() } = {}) {
  const mine = { complete: egress.complete === true, ledger: marksOf(egress.ledger) };
  const used = spentOf(egress, spent);
  for (let tries = 0; tries < SAVE_TRIES; tries += 1) {
    const now = Date.now();
    const found = tries === 0 && opened !== null ? opened : await readRecord(store, key);
    if (found.record !== null && (found.record.broken === true || !sameOwner(found.record.owner, owner))) throw new Error("turn_not_ours");
    const live = found.record !== null && Number(found.record.expires) > now;
    const theirs = live ? { complete: found.record.complete === true, ledger: marksOf(found.record.ledger) } : { complete: false, ledger: marksOf(null) };
    theirs.ledger.asked = theirs.ledger.asked.filter((ask) => !gone.has(ask.id));
    // The words are only ever the kept ones: no call writes them.
    const said = live ? keptWords(found.record) : null;
    const tapped = live ? keptTapped(found.record) : null;
    // The group is Context's first answer for the turn, and what was spent only grows.
    const chat = (live ? groupOf(found.record.group) : null) ?? group;
    const spentNow = spentOf(null, { liked: used.liked || (live && found.record.spent?.liked === true), reshown: used.reshown || (live && found.record.spent?.reshown === true) });
    // So is the routine: only ever the one the turn was opened for.
    const routine = live && typeof found.record.routine === "string" ? found.record.routine : null;
    const note = routine !== null && typeof found.record.note === "string" ? found.record.note : null;
    const both = merged(theirs, mine);
    // Nothing new: the same marks and asks, the group already kept, nothing more spent, no ask dropped.
    const same = live && JSON.stringify(both) === JSON.stringify({ complete: found.record.complete === true, ledger: marksOf(found.record.ledger) }) && (chat === null || found.record.group !== undefined) && spentNow.liked === (found.record.spent?.liked === true) && spentNow.reshown === (found.record.spent?.reshown === true);
    if (same && Number(found.record.expires) - now > TURN_TTL_MS / 2) return;
    const history = live ? keptHistory(found.record) : [];
    // A note run's window (`noteRunTurn.js`): only ever the one Context opened it with, never made longer.
    const noteRun = live && Number.isFinite(found.record.noteRun) ? found.record.noteRun : null;
    const words = said === null ? {} : { words: { text: said, ...(tapped === null ? {} : { tapped }), ...(history.length > 0 ? { history } : {}) } };
    const record = { v: 1, owner, expires: now + TURN_TTL_MS, ...both, ...words, ...(routine === null ? {} : { routine }), ...(note === null ? {} : { note }), ...(chat === null ? {} : { group: chat }), ...(noteRun === null ? {} : { noteRun }), ...(spentNow.liked || spentNow.reshown ? { spent: spentNow } : {}) };
    const onlyIf = found.etag === null ? { absent: true } : { etagMatches: found.etag };
    const written = await store.put(key, JSON.stringify(record), { onlyIf });
    if (written !== null) return;
  }
  throw new Error("turn_save_raced");
}

/**
 * The Tex service's door action (`callTexAction`): `{ op: "open" }` mints a turn bound to this session's grant and
 * answers `{ turn }`, its name and nothing else. The inbound handoff opens its turn with `{ op: "open", turn, words:
 * { text, from } }`: the Worker's own turn name and the person's message, kept as the judge's words for every call of
 * that turn (`texTurnWords.js`). Words go in once, before the turn's first call: a name already kept is refused, so a
 * second write, or one after a call of the turn, changes nothing. A sender who is not this grant's person (or one of a
 * group chat's people) is refused, and nothing is kept. An app chat's words (`from: "app:<userId>"`, with `sent`) are
 * kept only when every message they name matches a send Context recorded at its own door and no turn has claimed
 * (`appSends.js` `claimAppSends`). `door` is what the `TexMcp` binding hands over.
 */
export async function texTurnAction(store, session, args, door = {}) {
  const a = args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
  if (a.op !== "open") return toolError("Pass op open to start a turn.");
  const owner = ownerOf(session);
  if (owner === null) return toolError("This grant can't keep a turn. Make the call without _meta.turn instead.");
  const named = a.turn !== undefined && a.turn !== null;
  if (named && (typeof a.turn !== "string" || !TURN_NAME.test(a.turn))) return toolError("turn is a turn name of 8 to 64 letters, digits, - or _. Pass one, or leave it out for one minted here.");
  // A routine's run (`Supa-Media/tex:tex/gateway/agent/routineHere.js`): its own grant, its note's words, a routine its writer reads.
  let routine = null;
  let note = null;
  if (a.routine !== undefined) {
    const checked = await routineToOpen(store, session, a, door);
    if (checked.refused) return checked.refused;
    routine = checked.routine;
    note = checked.note;
  }
  let words = null;
  if (a.words !== undefined) {
    const read = wordsOf(a.words);
    if (read.refused) return read.refused;
    if (appWords(read.words)) {
      // An app chat's sends are claimed once (`appSends.js`): a name already kept is refused before any is spent.
      if (named && (await turnKept(store, a.turn))) return alreadyOpen();
      if (!(await claimAppSends(store, session, read.words))) return toolError("These words aren't this grant's person's own app messages, or a turn already kept them, so nothing was kept. Open the turn with the messages it answers, as they were sent.");
    } else if (!(await senderOfTurn(session, read.words.from, door))) return toolError("These words aren't from this grant's person or this chat's people, so nothing was kept. Open the turn with the words of the text it answers, from its sender.");
    // The chat's last turns, read by Context from the chat's own ledger now, beside them (`texTurnHistory.js`).
    const history = await chatHistoryFor(store, session);
    words = { text: read.words.text, ...(read.words.tapped ? { tapped: read.words.tapped } : {}), ...(history.length > 0 ? { history } : {}) };
  }
  // A group chat's turn keeps who it is from and who is in it, as the control plane names them (`texTurnMarks.js`).
  const group = await chatPeopleOf(session, door);
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const turn = named ? a.turn : `ct${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  // A routine's turn is one of ours, seen whole, as `/agent` marks it (`watchWhatLeaves.js`); its words are its note's body.
  const record = { v: 1, owner, expires: Date.now() + TURN_TTL_MS, complete: routine !== null, ledger: marksOf(newLedger()), ...(words === null ? {} : { words }), ...(routine === null ? {} : { routine, note }), ...(group === null ? {} : { group }) };
  let written;
  try {
    // Created, never replaced: one write of a turn's words, and none once any call of the turn was kept.
    written = await store.put(keyOf(turn), JSON.stringify(record), { onlyIf: { absent: true } });
  } catch {
    return unreachable();
  }
  if (written === null) return alreadyOpen();
  return ok(routine === null ? { turn } : { turn, routine });
}

/**
 * The routine a turn is opened for (`{ op: "open", routine }`), as `/agent` reads it before a routine's run
 * (`agent/routine.js` `routinePathFrom`, `loadRoutine`): only on a routine's own grant (`context_routines`), never with
 * words from the call, a path in a routine's schedule folder, and a note this grant's writer reads now and that has
 * not moved. `{ routine, note }`, the note's body from that read being the turn's words for the sharing judge, as
 * `/agent` judges a routine's run on its note (`readTheHistory.js`); or `{ refused }`. `door.callTool` reads the note as this session, every gate a model's read meets.
 */
async function routineToOpen(store, session, a, door) {
  if (session?.actorClientId !== ROUTINES_CLIENT_ID) return { refused: toolError("Only a routine's own connection opens a routine's turn. Open the turn without routine.") };
  if (a.words !== undefined) return { refused: toolError("A routine's turn takes its words from its note, never the call. Open it with routine alone.") };
  const path = a.routine;
  if (typeof path !== "string" || path === "" || path.length > MAX_ROUTINE_PATH || routineFromPath(path)?.kind !== "routine") return { refused: toolError("routine is the path of a note in a routine's schedule folder. Pass one, then try again.") };
  if (typeof door.callTool !== "function") return { refused: toolError("No way to read the routine here. Call it over the TexMcp binding instead.") };
  let read;
  try {
    read = await door.callTool({ name: "read_note", arguments: { path } }, store, session, { legacy: true });
  } catch {
    return { refused: unreachable() };
  }
  const text = read?.content?.[0]?.text;
  const header = typeof text === "string" ? text.slice(0, text.indexOf("\n\n") === -1 ? text.length : text.indexOf("\n\n")) : "";
  if (read?.isError === true || typeof text !== "string" || /^moved_from:/m.test(header) || !header.split("\n").includes(`path: ${path}`)) {
    // Marked, so Tex's Worker answers its cron `routine_gone` (404) as `/agent` does, and the run is not posted anywhere else.
    return { refused: { ...toolError("That routine is gone, has moved, or its writer can't see it any more, so no turn was opened. Run the routine from its note's current path, then try again."), structuredContent: { refused: "routine_gone" } } };
  }
  return { routine: path, note: noteBody(text.slice(text.indexOf("\n\n") === -1 ? text.length : text.indexOf("\n\n") + 2)) };
}

/**
 * A routine note's text below its front matter, as `agent/routine.js` `routineBody` reads it for the in-process judge,
 * kept to its last `MAX_TURN_WORDS` characters (the judge reads only the last of them, `privacy/judge.js`).
 */
function noteBody(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let body = text.trim();
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && (line.trim() === "---" || line.trim() === "..."));
    if (end !== -1) body = lines.slice(end + 1).join("\n").trim();
  }
  return body.slice(-MAX_TURN_WORDS);
}

const alreadyOpen = () => toolError("This turn is already open, so nothing was kept. Open a new turn for a new text.");

/** Whether a record is kept under `turn`'s name; true when the store cannot say, so nothing is spent on a doubt. */
async function turnKept(store, turn) {
  try {
    const found = await store.get(keyOf(turn));
    return found !== null && found !== undefined;
  } catch {
    return true;
  }
}
