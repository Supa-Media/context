/**
 * The org chart as the workspace object reads it: the position notes and area notes it holds, copied into tables that
 * change with them (`orgTables.js`). Nothing is published, and the notes stay the source of truth
 * (`docs/decisions/identity-and-access/org-chart-is-the-notes.md`).
 *
 * Every reader here (role mail, reviews, the owed list, the live office, assistant cut-over) calls `orgChart(sql)`,
 * which works the seats out from the notes' front matter whenever one of them changed (`facts.js`), with the same
 * `positionsFromNotes` the gateway runs. So a save of a position note moves its seat on
 * the very next call, whoever saved it.
 *
 * What is not structure stays in the `ws_decisions` row `chart`: the decision grants an owner sets (links, rules,
 * authorizedHumans) and their version. Seats are no longer kept there.
 *
 * `since` (when a holder took a seat, so a new holder sees no role mail from before: `former-position-holders.md`) is
 * history, not structure: `ws_seat_since` records the first time this object read each (seat, holder) pair.
 */
import { isPositionNotePath, preferFolders } from "../organization/positionPaths.js";
import { isLinkedActor, positionsFromNotes } from "../organization/positionsFromNotes.js";
import { linkedActors, prepareActorLinks, TEXT_VERSION } from "./actorLinks.js";
import { lookedUp } from "./askedOnce.js";
import { workspaceFacts } from "./facts.js";
import { IS_ABOUT } from "./rows.js";
import { hasTable } from "./hasTable.js";
import { botCardsSaved } from "./botCards.js";
import { areasFromTables, orgSeats, orgStale, prepareOrgTables } from "./orgTables.js";
import { orgRowsCheck } from "./orgRowsCheck.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const POSITIONS_ROOT = "organization/positions/";
/** Paths one facts ask names (`facts.js` `PROPS_ASK_PATHS`). */
const ASK_PATHS = 1_000;

/** Each object's facts and whether CONTEXT_ORG_CORE numbers its positions, keyed by its SQLite handle. */
const sources = new WeakMap();

/** The object's `workspaceFacts`, registered as its org chart's source (`workspaceStore.js` builds its store with it). */
export function orgChartFacts(sql, objects, orgCore, actorLinks, moveLog) {
  const facts = workspaceFacts(sql, objects, { followsMoves: moveLog === "on" });
  prepareActorLinks(sql, actorLinks === "on");
  registerOrgSource(sql, { facts, orgCore, actorLinks });
  prepareOrgTables(sql);
  // An ask like the notes' own (`serve.js` `answerFacts`), answered from the chart's tables.
  return Object.assign(facts, { orgAreas: (_fields, sees) => orgAreasAsk(sql, sees) });
}

/**
 * Called once where the object builds its store (`workspaceStore.js`): `facts` is its `workspaceFacts`, `orgCore`
 * its CONTEXT_ORG_CORE, `actorLinks` its CONTEXT_POSITION_ACTOR_LINKS (`actorLinks.js`). A test of a reader that
 * holds no notes passes
 * `seats`, a function answering the positions the notes would.
 */
export function registerOrgSource(sql, { facts = null, orgCore = "", actorLinks = "", seats = null }) {
  // A `pos:` is a position's permanent ID wherever CONTEXT_ORG_CORE is set; the object does not know its own name to
  // narrow a list of workspaces by, and production runs it `on`.
  const value = typeof orgCore === "string" ? orgCore.trim().toLowerCase() : "";
  sources.set(sql, { facts, numbered: value !== "" && value !== "off", actorLinks: actorLinks === "on", seats });
}

function grantsRow(sql) {
  if (!hasTable(sql, "ws_decisions")) return { version: null, record: {} };
  const row = all(sql.exec("SELECT version, record FROM ws_decisions WHERE id = 'chart'"))[0];
  let record = {};
  try {
    record = JSON.parse(row?.record ?? "{}") ?? {};
  } catch {
    record = {};
  }
  return { version: row?.version ?? null, record };
}

function propsOf(facts, paths) {
  const found = new Map();
  for (let i = 0; i < paths.length; i += ASK_PATHS) {
    const answer = facts.props({ paths: paths.slice(i, i + ASK_PATHS) }, () => true);
    for (const row of answer?.props ?? []) {
      if (row.sealed || typeof row.props !== "string") continue;
      try {
        const parsed = JSON.parse(row.props);
        if (parsed?.properties && typeof parsed.properties === "object") found.set(row.path, parsed.properties);
      } catch {
        // A note whose facts do not parse has no seat, like one with invalid front matter.
      }
    }
  }
  return found;
}

/**
 * The seats the notes describe now: `positionsFromNotes` positions. Empty when this object has no facts source. Kept as
 * tables (`orgTables.js`) that a change to one of the notes marks in the same statement, so reading them again costs one
 * row until something changed: a check-in asked for the chart more than thirty times, about 1,600 rows each (2026-12-26).
 */
export function seatsFromNotes(sql) {
  const source = sources.get(sql);
  if (typeof source?.seats === "function") return source.seats();
  if (!source?.facts) return [];
  if (prepareOrgTables(sql)) return orgSeats(sql, () => readSeats(sql, source));
  return hasTable(sql, "ws_rows") ? readSeats(sql, source).seats : [];
}

/** A note was saved, moved or deleted: where the chart or a bot's card (`botCards.js`) is read from it, its rows are written again now, in the same step. */
export function orgSaved(sql) {
  botCardsSaved(sql);
  if (orgStale(sql)) seatsFromNotes(sql);
}

/** The folder this workspace keeps its areas in, wherever it was renamed to. */
export const areasRootOf = (sql) => sources.get(sql)?.facts?.jobs?.({}, () => true, () => true)?.jobs?.areas ?? "areas";

/**
 * The seats as one reader may see them: only positions whose note they may open (`sees`), with only the areas whose
 * page they may open, and no parent they can't see. Judged now, for every read: nothing kept says who may see a seat.
 */
export function seatsSeen(sql, seats, sees) {
  const root = areasRootOf(sql);
  const shown = seats.filter((seat) => typeof seat.path === "string" && sees(seat.path));
  const ids = new Set(shown.map((seat) => seat.id));
  return shown.map((seat) => ({
    ...seat,
    parent: ids.has(seat.parent) ? seat.parent : null,
    areas: (Array.isArray(seat.areas) ? seat.areas : []).filter((area) => typeof area === "string" && sees(`${root}/${area}/about.md`)),
  }));
}

/**
 * `{ask: "orgAreas"}`: every area the reader may see with the position it names and its metrics, from the chart's
 * tables, for the gateway's reading of the chart (`organization/organizationFiles.js`). `unread` is the areas it must open
 * itself.
 */
export function orgAreasAsk(sql, sees) {
  const source = sources.get(sql);
  if (!source?.facts || !prepareOrgTables(sql)) return { served: false };
  seatsFromNotes(sql);
  return { served: true, areasRoot: areasRootOf(sql), ...areasFromTables(sql, sees) };
}

/** The seats worked out from the notes, with what the tables keep beside them. */
function readSeats(sql, source) {
  const areasRoot = areasRootOf(sql);
  // Two path ranges the path index walks: the position notes, and the areas folder's `about.md` notes, each with its
  // text's own version, the one the facts compare (`facts.js`): a row's version can lag a save that landed
  // (`collabReplace.js` `recordVersion` never fails the save).
  const textVersion = hasTable(sql, "objects") ? TEXT_VERSION : "r.etag";
  const under = (prefix, only = "") =>
    all(sql.exec(`SELECT r.id AS id, r.path AS path, COALESCE(r.storage_key, 'notes/' || r.note_id || '.md') AS key, ${textVersion} AS version FROM ws_rows r WHERE r.path >= ? AND r.path < ? AND r.gone = 0 AND r.kind = 'file'${only} ORDER BY r.path`, prefix, prefix.slice(0, -1) + "0"));
  const abouts = (root) => under(root + "/", ` AND ${IS_ABOUT.replace("path", "r.path")}`);
  const positionRows = under(POSITIONS_ROOT);
  const cardRows = source.actorLinks ? abouts("bots") : [];
  const areaRows = abouts(areasRoot);
  const positionPaths = preferFolders([...positionRows, ...areaRows].map((row) => row.path).filter((path) => path.startsWith(POSITIONS_ROOT) && isPositionNotePath(path)));
  const areaPaths = [...positionRows, ...areaRows].map((row) => row.path).filter((path) => path.startsWith(areasRoot + "/") && path.endsWith("/about.md"));
  const props = propsOf(source.facts, [...positionPaths, ...areaPaths]);
  const positionNotes = positionPaths.filter((path) => props.has(path)).map((path) => ({ path, properties: props.get(path) }));
  const areaNotes = areaPaths
    .filter((path) => props.has(path))
    .map((path) => ({ position: props.get(path).position, area: path.slice(areasRoot.length + 1, -"/about.md".length), metrics: props.get(path).metrics }));
  const unread = areaPaths.filter((path) => !props.has(path));
  const linked = source.actorLinks && positionNotes.some(({ properties }) => isLinkedActor(properties.kind, properties.actor));
  const cards = linked ? propsOf(source.facts, cardRows.map((row) => row.path)) : null;
  const actorOf = cards === null ? undefined : linkedActors(sql, { rows: positionRows, cardRows, propsAt: (path) => cards.get(path) });
  const seats = positionsFromNotes(positionNotes, areaNotes, source.numbered, undefined, actorOf).positions;
  const keys = [...positionRows.filter((row) => isPositionNotePath(row.path)), ...areaRows, ...cardRows].map((row) => row.key).filter((key) => typeof key === "string");
  return { seats, areasRoot, areaNotes, unread, keys };
}

/** Who the seat at the note `path` is held by now, as the chart reads it (a linked `actor:` as its mail name), or null. */
export function seatActorAt(sql, path) {
  return seatsFromNotes(sql).find((seat) => seat.path === path)?.actor ?? null;
}

/**
 * When each seat's present holder took it. `ws_seat_since` keeps one row per seat: its holder as last read and when
 * that holder was first read there, so a handover (or a vacancy) starts a new time and a new holder sees no mail from
 * before it. The first read after this table exists seeds it from the seats the chart row used to keep, so a holder
 * seated before the change keeps the time it was seated.
 */
function sinceOf(sql, seats, legacy, now) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_seat_since (id TEXT PRIMARY KEY, actor TEXT NOT NULL, since INTEGER NOT NULL)");
  // full-scan-ok: LIMIT 1, whether the table has any row at all.
  if (Array.isArray(legacy) && all(sql.exec("SELECT 1 FROM ws_seat_since LIMIT 1")).length === 0) {
    for (const seat of legacy) {
      if (typeof seat?.id === "string" && Number.isFinite(seat.since)) {
        sql.exec("INSERT OR IGNORE INTO ws_seat_since (id, actor, since) VALUES (?, ?, ?)", seat.id, seat.actor ?? "", seat.since);
      }
    }
  }
  // One question for them all: the chart is read many times a second, and a question a seat was most of its cost.
  const kept = new Map(all(sql.exec("SELECT id, actor, since FROM ws_seat_since WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(seats.map((seat) => seat.id)))).map((row) => [row.id, row]));
  return seats.map((seat) => {
    const actor = seat.actor ?? "";
    const row = kept.get(seat.id);
    if (row && row.actor === actor) return { ...seat, since: Number(row.since) };
    sql.exec("INSERT OR REPLACE INTO ws_seat_since (id, actor, since) VALUES (?, ?, ?)", seat.id, actor, now);
    return { ...seat, since: now };
  });
}

/**
 * A position Tex holds is worked by the person above it (Seyi, 2026-12-23: "Tex should be able to be my EA and figure
 * out my asks if I give it that position"). Tex is each person's own app and never a bot that checks in, so `actor: tex`
 * read as a bot's lost every ask sent there. The seat answers as the nearest person it reports up to, marked `tex`: what
 * reaches it is that person's, for their Tex to go through (`texAssistant.js`). With nobody above, it is as written.
 */
export function withTexSeats(seats) {
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  return seats.map((seat) => {
    if (seat.kind !== "bot" || String(seat.actor ?? "").toLowerCase() !== "tex") return seat;
    let above = byId.get(seat.parent);
    for (let hops = 0; above && !(above.kind === "human" && above.actor) && hops < seats.length; hops += 1) above = byId.get(above.parent);
    if (!(above?.kind === "human" && above.actor)) return seat;
    return { ...seat, kind: "human", actor: above.actor, tex: true, ...(above.handle ? { handle: above.handle } : {}) };
  });
}

/** The chart as mail, asks and reviews read it: `orgChartAsWritten`, each position Tex holds worked by its person. */
export function orgChart(sql, now = Date.now()) {
  const chart = orgChartAsWritten(sql, now);
  return { ...chart, seats: withTexSeats(chart.seats) };
}

/**
 * `{version, seats, links}`: `seats` read from the notes now (id, kind, actor, path, parent, areas, aliases, title,
 * `handle` of a person, since), `links` and `version` the decision grants an owner set (`ws_decisions` row `chart`).
 */
export function orgChartAsWritten(sql, now = Date.now()) {
  const chart = lookedUp(sql, "chart", () => chartNow(sql, now));
  // Each caller gets seats of its own, whoever else was handed the same chart.
  return { ...chart, seats: chart.seats.map((seat) => ({ ...seat, areas: [...seat.areas] })) };
}

/** The org tables compared with the notes, now and then, counted only (`orgRowsCheck.js`, SUPA-476). Answers nobody. */
function checkRows(sql, source, now) {
  if (!source?.facts || !prepareOrgTables(sql)) return;
  orgRowsCheck(sql, () => readSeats(sql, source), now);
}

/** The comparison as a chart read makes it, for tests: once per interval, and only over an object that holds the chart. */
export function checkOrgRows(sql, now) {
  checkRows(sql, sources.get(sql), now);
}

function chartNow(sql, now) {
  const { version, record } = grantsRow(sql);
  const fromNotes = seatsFromNotes(sql);
  checkRows(sql, sources.get(sql), now);
  const seats = sinceOf(sql, fromNotes, record.mailSeats, now).map(({ id, kind, actor, path, parent, areas, aliases, title, handle, since }) => ({
    id,
    kind,
    actor,
    path,
    parent: parent ?? null,
    areas: [...(areas ?? [])],
    since,
    ...(aliases?.length ? { aliases } : {}),
    ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}),
    ...(handle ? { handle } : {}),
  }));
  return { version, seats, links: Array.isArray(record.links) ? record.links : [] };
}
