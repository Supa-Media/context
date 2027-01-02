/**
 * The org chart as the workspace object reads it. Which positions there are is the chart app's to say, from the notes
 * (`apps/chart.js`); what is decided by them is here and in what reads this. Nothing is published, and the notes stay the
 * source of truth (`docs/decisions/identity-and-access/org-chart-is-the-notes.md`).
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
import { chartApp, chartAppId } from "../apps/chart.js";
import { withTexSeats } from "../seats/texSeats.js";
import { lookedUp } from "./askedOnce.js";
import { appsOff } from "./appsOff.js";
import { hasTable } from "./hasTable.js";
import { botCardsSaved } from "./botCards.js";

/** One of the seats, by its id or a name it had. */
export { positionByIdOrAlias } from "../seats/positionIds.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Each object's facts, its chart (null with no app that keeps one) and whether that app is on, keyed by its SQLite handle. */
const sources = new WeakMap();

/**
 * Called once where the object builds its store (`workspaceStore.js`): `facts` is its `workspaceFacts`, `orgCore`
 * its CONTEXT_ORG_CORE, `actorLinks` its CONTEXT_POSITION_ACTOR_LINKS (`organization/object/actorLinks.js`). A test of a reader that
 * holds no notes passes
 * `seats`, a function answering the positions the notes would.
 */
export function registerOrgSource(sql, { facts = null, orgCore = "", actorLinks = "", seats = null }) {
  // A `pos:` is a position's permanent ID wherever CONTEXT_ORG_CORE is set; the object does not know its own name to
  // narrow a list of workspaces by, and production runs it `on`.
  const value = typeof orgCore === "string" ? orgCore.trim().toLowerCase() : "";
  const numbered = value !== "" && value !== "off";
  const app = facts ? chartApp() : null;
  const chart = app === null ? null : app.start(sql, { facts, numbered, actorLinks: actorLinks === "on", areasRootNow: () => areasRootOf(sql) });
  if (app !== null && typeof chart?.seats !== "function") throw new TypeError("Missing org chart reader");
  const [id, switches] = chart === null ? [null, null] : [chartAppId(), appsOff(sql)];
  sources.set(sql, { facts, seats, chart, isOn: () => switches !== null && switches.isOn(id) });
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

/**
 * The positions there are now, as the chart's app reads them from the notes; none where no app keeps a chart or its owner
 * has it off. Off is exactly a build without it, so nobody can do more by it, and nothing kept beside the chart is written.
 */
export function seatsFromNotes(sql) {
  const source = sources.get(sql);
  return isOn(source) ? readSeats(source) : [];
}

/** Whether an app keeps a chart here and its owner has it on. */
export const orgIsOn = (sql) => isOn(sources.get(sql));

const isOn = (source) => typeof source?.seats === "function" || (source?.chart != null && source.isOn());

function readSeats(source) {
  if (typeof source.seats === "function") return source.seats();
  const seats = source.chart.seats();
  if (!Array.isArray(seats)) throw new TypeError("Missing org chart positions");
  return seats;
}

/** A note was saved, moved or deleted: where the chart or a bot's card (`botCards.js`) is read from it, its rows are written again now, in the same step. */
export function orgSaved(sql) {
  botCardsSaved(sql);
  if (sources.get(sql)?.chart?.stale()) seatsFromNotes(sql);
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
 * `{ask: "orgAreas"}`: every area the reader may see with the position it names and its metrics, for the gateway's reading
 * of the chart (`organization/organizationFiles.js`).
 */
export function orgAreasAsk(sql, sees) {
  const found = sources.get(sql)?.chart?.areas(sees) ?? null;
  return found === null ? { served: false } : { served: true, areasRoot: areasRootOf(sql), ...found };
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

/** The chart as mail, asks and reviews read it: `orgChartAsWritten`, each position Tex holds worked by its person. */
export function orgChart(sql, now = Date.now()) {
  const chart = orgChartAsWritten(sql, now);
  return { ...chart, seats: withTexSeats(chart.seats) };
}

/**
 * The same whether or not its app is on, for two things alone: recording that an ask was answered or closed, which has to
 * be true when the app is on again, and a refusal an owner set (`mail/mailReach.js`), since a switch takes away no
 * protection (`plugins/enablement.js`). Nothing is opened, routed or shown by it.
 */
export function orgChartKept(sql, now = Date.now()) {
  const chart = lookedUp(sql, "chart kept", () => chartNow(sql, now, { kept: true }));
  return { ...chart, seats: withTexSeats(chart.seats.map((seat) => ({ ...seat, areas: [...seat.areas] }))) };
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

/** The chart app's own check of what it keeps, made with each reading of the chart while it is on. It changes no answer. */
export function checkOrgRows(sql, now, on = isOn(sources.get(sql))) {
  if (on) sources.get(sql).chart?.check(now);
}

function chartNow(sql, now, { kept = false } = {}) {
  const { version, record } = grantsRow(sql);
  const source = sources.get(sql);
  const on = (kept && source?.chart != null) || isOn(source);
  const fromNotes = on ? readSeats(source) : [];
  checkOrgRows(sql, now, on);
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
