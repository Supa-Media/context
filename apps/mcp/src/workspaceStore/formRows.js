/**
 * Rows landing in a form's answer sheet wake the owner's Tex (forms cut A3, signed off by the owner and the forms
 * lead, 2026-12-04; `docs/decisions/forms/form-wakes.md`).
 *
 * A form whose `responses:` names a sheet (`forms/<name>/<name>.csv`, cut A2) keeps its answers as rows with an `Id`.
 * When rows are added or changed there, the owner's Tex gets one turn naming the row ids, never their values: it reads
 * the rows itself, at its own clearance. This object is where it is decided:
 *
 *   - **Which sheets.** A note saved here with a ```form block is read for its `responses:` sheet (`noted`, from the
 *     object's `onPut`): `ws_form_index` keeps note id to sheet path, and a form's live path is read from its row when
 *     it is needed, so a moved or deleted form is followed. A sheet only wakes when its form note is `<name>.md` and
 *     the sheet is exactly `forms/<name>/<name>.csv`: any other sheet a form names is logged `path_mismatch` (Tex
 *     would call the wake invalid). A sheet no form names wakes nothing.
 *   - **What changed.** A sheet's bytes live in the files bucket, not in this object (`store/noteIdKeys.js`
 *     `idKeyFor`), so the gateway hands each save of a sheet here (`saved`, the op `ws.form.saved`, from
 *     `forms/wakeFeed.js`). Each row is hashed by its id and compared with the hashes kept in `ws_form_rows`: a new
 *     id is "added", a new hash "changed", a row gone wakes nothing. The first sight of a sheet since a form named it
 *     is its baseline: rows stamped (`At`) before the form named it wake nothing.
 *   - **When.** A form's pending ids (`ws_form_pending`) go two minutes after the first, so rows that land together
 *     ride one wake; at most twelve wakes a form in a rolling hour (`ws_form_sent`). Past that, rows wait for the
 *     next free slot and go together, `batched: true`. A wake carries at most 500 ids; the rest take the next slot.
 *   - **Never Tex's own rows.** Only the gateway knows who saved: a Tex session's own sheet edit arrives marked
 *     (`own`), or its mark arrives on its own (`own()`, the op `ws.form.own`) for a save already seen. A marked
 *     save's rows are dropped, never woken. A form answer Tex enters for a person (`submit_form`) is a respondent's
 *     answer and is not marked. The twelve-an-hour cap bounds any loop that gets past this.
 *   - **Whose Tex.** A person's own workspace only, in this cut (`formWakeOwner`).
 *   - **Or any bot.** A playbook whose front matter names handlers (`handler: grok-bot`, or a list) sends its rows to
 *     each bot named there, through the bot's own webhook (`type: "form"`, ids only), in a shared workspace too; Tex
 *     is woken then only when the list names `tex` (Dev, 2026-12-07: "it should work for any bot connected to the
 *     mcp"). A bot hears of added rows only, so its own write-back never calls it. A name that is no bot card here
 *     reaches nobody and is logged `handler_unknown`.
 *
 * Only ids, hashes, times and etags are kept, and a log line is a code and two numbers: never a value, path or name.
 * Behind `CONTEXT_FORMS_WAKE = "on"` (staging and previews); anything else and nothing here writes or sends.
 */

import { parseFormBlocks } from "../forms/parseBlock.js";
import { RESPONSE_ID_RE } from "../forms/grammar.js";
import { parseSheet } from "../sheets/csv.js";
import { normalizePath } from "../notes/paths.js";
import { etagHex } from "../texStore/sha256.js";
import fileKinds from "../../../../packages/shared/src/fileKinds.cjs";

const { isNotePath, isSheetPath } = fileKinds;
/** The suffix Tex's `readFormWake` requires of a form path, as written. */
const TEX_NOTE_SUFFIX = ".md";

/** A form's pending rows wait this long after the first, so rows that land together ride one wake. */
export const FORM_WINDOW_MS = 2 * 60 * 1000;
/** Wakes a form may make in a rolling hour. */
export const FORM_WAKES_PER_HOUR = 12;
/** Ids one wake carries, as Tex reads them (`readFormWake`). */
export const FORM_WAKE_MAX_ROWS = 500;
const HOUR_MS = 60 * 60 * 1000;
/** How long a Tex session's mark on a save is kept. */
const MARK_KEPT_MS = 10 * 60 * 1000;
/** A row sent later than its window by more than this was held: its wake says `batched`. */
const HELD_GRACE_MS = 60 * 1000;
const MAX_ID = 64;
/** An answer's `At` is stamped to the minute: one stamped in the minute a form named its sheet is after it. */
const STAMP_SLACK_MS = 60 * 1000;
/** A form note with no live row for this long is taken out of the index. */
const INDEX_ORPHAN_MS = 24 * 60 * 60 * 1000;

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_form_index (note_id TEXT NOT NULL, csv TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (note_id, csv))",
  "CREATE INDEX IF NOT EXISTS ws_form_index_csv ON ws_form_index (csv)",
  "CREATE TABLE IF NOT EXISTS ws_form_seen (csv TEXT PRIMARY KEY, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_form_rows (csv TEXT NOT NULL, row_id TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (csv, row_id))",
  "CREATE TABLE IF NOT EXISTS ws_form_pending (csv TEXT NOT NULL, row_id TEXT NOT NULL, kind TEXT NOT NULL, first_at INTEGER NOT NULL, etag TEXT NOT NULL, PRIMARY KEY (csv, row_id))",
  "CREATE TABLE IF NOT EXISTS ws_form_sent (csv TEXT NOT NULL, at INTEGER NOT NULL)",
  // New answers a bot has not heard of, because Bots was off when they came.
  "CREATE TABLE IF NOT EXISTS ws_form_held (csv TEXT NOT NULL, row_id TEXT NOT NULL, PRIMARY KEY (csv, row_id))",
  "CREATE INDEX IF NOT EXISTS ws_form_sent_csv ON ws_form_sent (csv, at)",
  "CREATE TABLE IF NOT EXISTS ws_form_own (csv TEXT NOT NULL, etag TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (csv, etag))",
  "CREATE TABLE IF NOT EXISTS ws_form_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const bareEtag = (etag) => (typeof etag === "string" ? etag.replace(/"/g, "") : "");

/** `forms/<name>/<name>`'s name for a form note `<folders>/<name>.md`, or null when Tex would refuse the form path. */
function formName(form) {
  // A note (`isNotePath`), and the exact lowercase suffix: Tex's rule is case-sensitive, so `Form.MD` is no form there.
  if (!isNotePath(form) || !form.endsWith(TEX_NOTE_SUFFIX) || form.endsWith(`.playbook${TEX_NOTE_SUFFIX}`)) return null;
  if (form.startsWith("/") || form.split("/").includes("..")) return null;
  const name = form.slice(form.lastIndexOf("/") + 1, -TEX_NOTE_SUFFIX.length);
  return name === "" ? null : name;
}

/**
 * The turn body Tex's `readFormWake` (its gateway's `formWake.js`, in Tex's repository) accepts, or null for one it would
 * refuse. `rows` is `[{id, kind}]`; only ids and kinds ride, never a value.
 *
 * @param {{form: string, csv: string, rows: {id: string|number, kind: "added"|"changed"}[], batched: boolean, by?: "tex"}} wake
 */
export function formWakeBody({ form, csv, rows, batched, by }) {
  const name = formName(form);
  if (name === null || csv !== `forms/${name}/${name}.csv`) return null;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > FORM_WAKE_MAX_ROWS) return null;
  const okId = (id) => (typeof id === "string" || typeof id === "number") && String(id).length <= MAX_ID;
  if (!rows.every((row) => okId(row?.id) && (row.kind === "added" || row.kind === "changed"))) return null;
  return {
    event: "form.rows",
    form,
    csv,
    playbook: `forms/${name}/${name}.playbook.md`,
    rows: rows.map((row) => row.id),
    kinds: rows.map((row) => row.kind),
    batched: batched === true,
    ...(by === "tex" ? { by } : {}),
  };
}

/**
 * Whose Tex a form's rows wake: `person:<workspaceId>` in a person's own workspace, else null (nothing wakes).
 *
 * TODO(forms A3 follow-up): a team workspace's form wakes the member who published (created) the form, by id only,
 * and nobody once that member has left the workspace. Resolve that here and nowhere else.
 */
export function formWakeOwner({ workspaceKind, workspaceId }) {
  if (typeof workspaceId !== "string" || workspaceId === "") return null;
  return workspaceKind === "personal" ? `person:${workspaceId}` : null;
}

/** Handlers one playbook may name; past this the rest are ignored. */
export const FORM_MAX_HANDLERS = 5;

/**
 * The names a playbook's front matter gives as its handlers (`handler:` or `handlers:`, a name, a comma list or a
 * list), trimmed, at most `FORM_MAX_HANDLERS`; null when it names none, so the form keeps its default (Tex).
 */
export function handlerNames(properties) {
  const raw = properties?.handlers ?? properties?.handler;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const names = [...new Set(list.filter((name) => typeof name === "string").map((name) => name.trim().replace(/^@/, "")).filter((name) => name !== ""))];
  return names.length === 0 ? null : names.slice(0, FORM_MAX_HANDLERS);
}

/** The sheet paths a note's form blocks name for their answers. */
function sheetsNamed(text) {
  const found = new Set();
  for (const block of parseFormBlocks(text)) {
    const path = typeof block?.config?.responses === "string" ? normalizePath(block.config.responses) : null;
    if (path && isSheetPath(path)) found.add(path);
  }
  return [...found];
}

/** A row's hash over every cell in column order: an edit anywhere in the row, a vote included, is a change. */
function rowHash(columns, row) {
  return etagHex(new TextEncoder().encode(JSON.stringify(columns.map((column) => row[column.name] ?? ""))));
}

/**
 * `{noted, drain, saved, own, wake, runDue}` over the object's SQL.
 *
 * @param {any} sql
 * `facts` reads a playbook's front matter, `bots()` is the object's bot directory (`botDirectory.js`) and `tell` the
 * control plane's bot call (`workspaceStore.js` `tellBot`): without them a form wakes Tex only, as before.
 *
 * @param {{rows: {byNoteId: (id: string) => {path: string}|null, workspaceId: () => string|null}, objects: {get: (key: string) => any}, env: any, facts?: any, bots?: () => any, tell?: ((message: object) => Promise<any>|null)|null, arm?: () => void, defer?: (work: () => void) => void, now?: () => number, log?: (line: string) => void}} deps
 */
export function formRowsWatch(sql, { rows, objects, env, facts = null, bots = () => null, botsOn = () => true, tell = null, arm = () => {}, defer = (work) => queueMicrotask(work), now = Date.now, log = (line) => console.log(line) }) {
  const enabled = () => env?.CONTEXT_FORMS_WAKE === "on";
  let made = false;
  const ready = () => {
    if (made) return;
    for (const statement of SCHEMA) sql.exec(statement);
    made = true;
  };
  const pendingNotes = new Set();
  let scheduled = false;
  // A held form's `capped` line is said once per hold, not on every alarm.
  const cappedSaid = new Set();

  // A line about a bot handler says so; Tex's lines keep their shape.
  const say = (outcome, count, batched = false, handler = "tex") => log(JSON.stringify({ event: "form_rows_wake", outcome, rows: count, batched, ...(handler === "tex" ? {} : { handler }) }));
  const meta = (key) => all(sql.exec("SELECT v FROM ws_form_meta WHERE k = ?", key))[0]?.v ?? null;

  /** Read a saved note's form blocks again, and keep the sheets they name. */
  function index(noteId) {
    const object = objects.get(`notes/${noteId}.md`);
    const text = object?.body ? new TextDecoder().decode(object.body) : "";
    const named = sheetsNamed(text);
    const held = all(sql.exec("SELECT csv FROM ws_form_index WHERE note_id = ?", noteId)).map((row) => row.csv);
    if (held.length === named.length && held.every((csv) => named.includes(csv))) return;
    sql.exec("DELETE FROM ws_form_index WHERE note_id = ?", noteId);
    for (const csv of named) sql.exec("INSERT INTO ws_form_index (note_id, csv, at) VALUES (?, ?, ?)", noteId, csv, now());
  }

  function drain() {
    scheduled = false;
    const ids = [...pendingNotes];
    pendingNotes.clear();
    if (!enabled()) return;
    ready();
    for (const noteId of ids) {
      try {
        index(noteId);
      } catch {
        // Reading a form never fails a save; its next save reads it again.
      }
    }
  }

  /** The live forms naming `csv`, `[{form, at}]`; an index row whose note is gone is dropped. */
  function formsNaming(csv) {
    const found = [];
    for (const { note_id: noteId, at } of all(sql.exec("SELECT note_id, at FROM ws_form_index WHERE csv = ?", csv))) {
      const path = rows.byNoteId(noteId)?.path ?? null;
      if (typeof path !== "string") {
        // A new note's bytes land before its row (`createNote.js`), and its sheet is made in the same save: a form
        // with no row yet is kept. One whose row has been gone a day is a deleted form.
        if (Number(at) < now() - INDEX_ORPHAN_MS) sql.exec("DELETE FROM ws_form_index WHERE note_id = ?", noteId);
        continue;
      }
      found.push({ form: path, at: Number(at) });
    }
    return found;
  }

  /** The form a sheet wakes for, `{form, at}`, `{mismatch: true}` when only a form Tex would refuse names it, or null. */
  function formOf(csv) {
    const named = formsNaming(csv);
    if (named.length === 0) return null;
    return named.find(({ form }) => formName(form) !== null && csv === `forms/${formName(form)}/${formName(form)}.csv`) ?? { mismatch: true };
  }

  const owner = () => formWakeOwner({ workspaceKind: meta("kind"), workspaceId: rows.workspaceId() });

  /**
   * Who a form's rows go to: `{tex, bots, unknown}`. The playbook's `handler:` names them; with none, Tex alone.
   * `bots` are mail names with a card here, so a call is signed for a bot this workspace knows.
   */
  function handlersOf(form) {
    const name = formName(form);
    if (name === null || facts === null || typeof facts?.props !== "function") return { tex: true, bots: [], unknown: 0 };
    let properties = null;
    try {
      const found = facts.props({ paths: [`forms/${name}/${name}.playbook.md`] }, () => true).props?.[0];
      if (found && !found.sealed) properties = JSON.parse(found.props ?? "null")?.properties ?? null;
    } catch {
      properties = null;
    }
    const names = handlerNames(properties);
    if (names === null) return { tex: true, bots: [], unknown: 0 };
    const directory = bots();
    const out = { tex: false, bots: [], unknown: 0 };
    for (const each of names) {
      if (each.toLowerCase() === "tex") {
        out.tex = true;
        continue;
      }
      // A holder-style name (`Grok Bot`, `Muse (@shyoh)`) or the mail name itself (`grok-bot`).
      const mail = directory?.cardOf?.(each) ? directory.mailOf(each) : directory?.cardOfMail?.(each.toLowerCase()) ? each.toLowerCase() : null;
      if (typeof mail === "string" && mail !== "" && !out.bots.includes(mail)) out.bots.push(mail);
      else out.unknown += 1;
    }
    return out;
  }
  /** Whether anybody can take this form's rows: Tex in a person's own workspace, or a bot the playbook names. */
  const anyHandler = (form) => {
    const handlers = handlersOf(form);
    return (handlers.tex && owner() !== null) || (handlers.bots.length > 0 && typeof tell === "function");
  };

  function pruneMarks() {
    sql.exec("DELETE FROM ws_form_own WHERE at < ?", now() - MARK_KEPT_MS);
  }
  const marked = (csv, etag) => all(sql.exec("SELECT 1 AS hit FROM ws_form_own WHERE csv = ? AND etag = ?", csv, etag)).length > 0;
  const mark = (csv, etag) => sql.exec("INSERT INTO ws_form_own (csv, etag, at) VALUES (?, ?, ?) ON CONFLICT(csv, etag) DO UPDATE SET at = excluded.at", csv, etag, now());

  /** The rows a save added or changed, `[{id, kind}]`, with the sheet's hashes brought up to date. */
  function diff(csv, text, since) {
    const sheet = parseSheet(text);
    if (sheet.tooLarge) return null;
    const idColumn = sheet.columns.find((column) => column.name.toLowerCase() === "id") ?? null;
    const atColumn = sheet.columns.find((column) => column.name.toLowerCase() === "at") ?? null;
    const current = new Map();
    sheet.rows.forEach((row, index) => {
      /*
        A row's id is one the gateway wrote (`RESPONSE_ID_RE`, what `newResponseId` makes and what
        `parseCsvResponses` holds a row to), else the row's 1-based number, as a sheet with no Id column is named.
        An `Id` cell is a cell like any other: whoever may write the sheet chooses its text, and this message
        carries "ids, never values" (`docs/decisions/forms/form-wakes.md`) — both into Tex's turn and into what
        this object keeps.
      */
      const cell = idColumn === null ? "" : String(row[idColumn.name] ?? "").trim();
      const id = RESPONSE_ID_RE.test(cell) ? cell : String(index + 1);
      if (id === "" || id.length > MAX_ID) return;
      const stamped = atColumn === null ? NaN : Date.parse(String(row[atColumn.name] ?? ""));
      current.set(id, { hash: rowHash(sheet.columns, row), stamped });
    });
    const firstSight = since !== null;
    const kept = new Map(all(sql.exec("SELECT row_id, hash FROM ws_form_rows WHERE csv = ?", csv)).map((row) => [row.row_id, row.hash]));
    const changes = [];
    for (const [id, { hash, stamped }] of current) {
      const before = kept.get(id);
      if (before === hash) continue;
      // First sight since a form named this sheet: only an answer stamped after that is news.
      if (firstSight ? Number.isFinite(stamped) && stamped >= since - STAMP_SLACK_MS : true) changes.push({ id, kind: before === undefined ? "added" : "changed" });
      sql.exec("INSERT INTO ws_form_rows (csv, row_id, hash) VALUES (?, ?, ?) ON CONFLICT(csv, row_id) DO UPDATE SET hash = excluded.hash", csv, id, hash);
    }
    for (const id of kept.keys()) {
      if (current.has(id)) continue;
      // A row taken out wakes nothing, and what waited for it goes with it.
      sql.exec("DELETE FROM ws_form_rows WHERE csv = ? AND row_id = ?", csv, id);
      sql.exec("DELETE FROM ws_form_pending WHERE csv = ? AND row_id = ?", csv, id);
    }
    return changes;
  }

  /** The earliest time `csv` may send at or after `at`: twelve sends in the rolling hour before it hold it. */
  function slotAt(csv, at) {
    const sent = all(sql.exec("SELECT at FROM ws_form_sent WHERE csv = ? AND at > ? ORDER BY at", csv, at - HOUR_MS)).map((row) => Number(row.at));
    return sent.length < FORM_WAKES_PER_HOUR ? at : sent[sent.length - FORM_WAKES_PER_HOUR] + HOUR_MS;
  }

  function windowEnd(csv) {
    const first = all(sql.exec("SELECT MIN(first_at) AS first FROM ws_form_pending WHERE csv = ?", csv))[0]?.first;
    return first === null || first === undefined ? null : Number(first) + FORM_WINDOW_MS;
  }

  function dueAt(csv) {
    const end = windowEnd(csv);
    return end === null ? null : slotAt(csv, end);
  }

  const pendingSheets = () => all(sql.exec("SELECT DISTINCT csv FROM ws_form_pending")).map((row) => row.csv);

  async function flush(csv, at) {
    const taken = all(sql.exec("SELECT row_id, kind, first_at FROM ws_form_pending WHERE csv = ? ORDER BY first_at, rowid LIMIT ?", csv, FORM_WAKE_MAX_ROWS));
    // Taken out before the send: whatever the answer, this batch is never sent again.
    for (const row of taken) sql.exec("DELETE FROM ws_form_pending WHERE csv = ? AND row_id = ?", csv, row.row_id);
    const batched = taken.some((row) => Number(row.first_at) + FORM_WINDOW_MS + HELD_GRACE_MS < at);
    const found = formOf(csv);
    if (found === null) return;
    if (found.mismatch) return say("path_mismatch", taken.length, batched);
    const body = formWakeBody({ form: found.form, csv, rows: taken.map((row) => ({ id: row.row_id, kind: row.kind })), batched });
    if (body === null) return say("path_mismatch", taken.length, batched);
    const handlers = handlersOf(found.form);
    if (handlers.unknown > 0) say("handler_unknown", taken.length, batched, "bot");
    let sent = false;
    if (handlers.tex) sent = (await wakeTex(body, taken.length, batched)) || sent;
    // A bot hears of new answers only: a row changed (by a person, or by the bot marking it done) never calls it, so a
    // bot that writes back to its own sheet cannot wake itself, the loop guard Tex gets from the gateway's mark.
    const added = body.rows.filter((_, index) => body.kinds[index] === "added");
    const botBody = { ...body, rows: added, kinds: added.map(() => "added") };
    if (added.length > 0) for (const bot of handlers.bots) sent = (await wakeBot(bot, botBody, added.length, batched)) || sent;
    if (sent) sql.exec("INSERT INTO ws_form_sent (csv, at) VALUES (?, ?)", csv, at);
  }

  /** The owner's Tex, woken with the form's turn. → whether it took it. */
  async function wakeTex(body, count, batched) {
    const to = owner();
    if (to === null) return (say("team_form", count, batched), false);
    const texting = env?.TEXTING;
    if (typeof texting?.formRows !== "function") return (say("absent", count, batched), false);
    let outcome;
    try {
      const answer = await texting.formRows({ workspaceId: rows.workspaceId(), owner: to, body });
      outcome = answer?.taken === true ? "sent" : "not_taken";
    } catch {
      outcome = "failed";
    }
    say(outcome, count, batched);
    return outcome === "sent";
  }

  /** One bot the playbook names, called through its webhook with the same ids. → whether it answered 2xx. */
  async function wakeBot(bot, body, count, batched) {
    if (typeof tell !== "function") return (say("absent", count, batched, "bot"), false);
    if (!botsOn()) {
      for (const id of body.rows) sql.exec("INSERT OR IGNORE INTO ws_form_held (csv, row_id) VALUES (?, ?)", body.csv, id);
      return (say("bots_off", count, batched, "bot"), false);
    }
    let outcome;
    try {
      const answer = await tell({ type: "form", bot, area: "", note: body.playbook, from: "form", form: body.form, csv: body.csv, rows: body.rows, kinds: body.kinds, batched: body.batched });
      outcome = answer?.ok === true ? "sent" : answer?.hook === false ? "no_hook" : "not_taken";
    } catch {
      outcome = "failed";
    }
    say(outcome, count, batched, "bot");
    return outcome === "sent";
  }

  return {
    /** The object's `onPut`: a saved note is read for its form blocks once the write has landed. */
    noted(key, change) {
      if (!enabled()) return;
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true) return;
      pendingNotes.add(match[1]);
      if (!scheduled) {
        scheduled = true;
        defer(drain);
      }
    },
    drain,
    /**
     * A sheet's save, handed over by the gateway (`ws.form.saved`): `text` is the sheet as saved, read here and never
     * kept; `own` says a Tex session made it as its own edit; `workspaceKind` is the session's word for this workspace.
     */
    saved({ path, etag, text, own = false, workspaceKind = null } = {}) {
      if (!enabled()) return { served: false };
      const csv = typeof path === "string" ? normalizePath(path) : null;
      if (!csv || !isSheetPath(csv) || typeof text !== "string") return { served: true, watched: false };
      ready();
      pruneMarks();
      if (workspaceKind === "personal" || workspaceKind === "shared") {
        sql.exec("INSERT INTO ws_form_meta (k, v) VALUES ('kind', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", workspaceKind);
      }
      const found = formOf(csv);
      if (found === null) return { served: true, watched: false };
      const tag = bareEtag(etag);
      const mine = own === true || (tag !== "" && marked(csv, tag));
      const seen = all(sql.exec("SELECT at FROM ws_form_seen WHERE csv = ?", csv))[0] ?? null;
      const since = seen === null ? Math.min(...formsNaming(csv).map((form) => form.at)) : null;
      const changes = diff(csv, text, since);
      if (changes === null) return { served: true, watched: true, changes: 0 };
      if (seen === null) sql.exec("INSERT INTO ws_form_seen (csv, at) VALUES (?, ?)", csv, now());
      if (mine && tag !== "") mark(csv, tag);
      if (changes.length === 0) return { served: true, watched: true, changes: 0 };
      if (found.mismatch) return (say("path_mismatch", changes.length), { served: true, watched: false, changes: changes.length });
      if (!anyHandler(found.form)) return (say("team_form", changes.length), { served: true, watched: false, changes: changes.length });
      if (mine) {
        // Tex's own edit is the newest change to these rows: whatever waited for them is dropped, not woken.
        for (const { id } of changes) sql.exec("DELETE FROM ws_form_pending WHERE csv = ? AND row_id = ?", csv, id);
        say("own_only", changes.length);
        return { served: true, watched: true, changes: changes.length, own: true };
      }
      for (const { id, kind } of changes) {
        sql.exec(
          "INSERT INTO ws_form_pending (csv, row_id, kind, first_at, etag) VALUES (?, ?, ?, ?, ?) ON CONFLICT(csv, row_id) DO UPDATE SET etag = excluded.etag",
          csv,
          id,
          kind,
          now(),
          tag,
        );
      }
      arm();
      return { served: true, watched: true, changes: changes.length };
    },
    /** A Tex session's mark on a sheet save (`ws.form.own`): the rows that save brought are dropped, never woken. */
    own({ path, etag } = {}) {
      if (!enabled()) return { served: false };
      const csv = typeof path === "string" ? normalizePath(path) : null;
      const tag = bareEtag(etag);
      if (!csv || !isSheetPath(csv) || tag === "") return { served: true, dropped: 0 };
      ready();
      pruneMarks();
      mark(csv, tag);
      const dropped = all(sql.exec("SELECT COUNT(*) AS n FROM ws_form_pending WHERE csv = ? AND etag = ?", csv, tag))[0]?.n ?? 0;
      sql.exec("DELETE FROM ws_form_pending WHERE csv = ? AND etag = ?", csv, tag);
      return { served: true, dropped: Number(dropped) };
    },
    /** Bots is on again (`botsSwitch.js`): its bots hear of the answers that came meanwhile and are still there. */
    async tellHeld() {
      if (!enabled()) return;
      ready();
      // full-scan-ok: answers that came while Bots was off, when a person turns it on.
      const held = all(sql.exec("SELECT held.csv, held.row_id FROM ws_form_held AS held JOIN ws_form_rows AS kept ON kept.csv = held.csv AND kept.row_id = held.row_id ORDER BY held.rowid"));
      // full-scan-ok: the same rows.
      sql.exec("DELETE FROM ws_form_held");
      for (const csv of new Set(held.map((row) => row.csv))) {
        const found = formOf(csv);
        if (found === null || found.mismatch) continue;
        const ids = held.filter((row) => row.csv === csv).map((row) => ({ id: row.row_id, kind: "added" }));
        for (let from = 0; from < ids.length; from += FORM_WAKE_MAX_ROWS) {
          const some = ids.slice(from, from + FORM_WAKE_MAX_ROWS);
          const body = formWakeBody({ form: found.form, csv, rows: some, batched: true });
          if (body !== null) for (const bot of handlersOf(found.form).bots) await wakeBot(bot, body, some.length, true);
        }
      }
    },
    /** When the alarm is next owed for a form's rows, or null. */
    wake() {
      if (!enabled()) return null;
      ready();
      const times = pendingSheets().map(dueAt).filter((at) => typeof at === "number");
      return times.length === 0 ? null : Math.min(...times);
    },
    /** Every form whose rows are due, sent; a held one is said `capped` once. */
    async runDue() {
      if (!enabled()) return;
      ready();
      const at = now();
      sql.exec("DELETE FROM ws_form_sent WHERE at <= ?", at - HOUR_MS);
      for (const csv of pendingSheets()) {
        for (let due = dueAt(csv); due !== null && due <= at; due = dueAt(csv)) {
          cappedSaid.delete(csv);
          await flush(csv, at);
        }
        const end = windowEnd(csv);
        if (end !== null && end <= at && !cappedSaid.has(csv)) {
          cappedSaid.add(csv);
          say("capped", Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_form_pending WHERE csv = ?", csv))[0]?.n ?? 0));
        }
      }
    },
  };
}
