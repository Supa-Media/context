/**
 * The org chart inside the workspace object: the position notes and area notes it holds, copied into tables that change
 * with them (`orgTables.js`). Context asks for it through `apps/chart.js`, which has the contract, and decides by it
 * (`workspaceStore/orgChart.js`). The notes stay the source of truth
 * (`docs/decisions/identity-and-access/org-chart-is-the-notes.md`).
 */
import { isLinkedActor } from "../../seats/actorLink.js";
import { isPositionNotePath, preferFolders } from "../../seats/positionPaths.js";
import { hasTable } from "../../workspaceStore/hasTable.js";
import { positionsFromNotes } from "../positionsFromNotes.js";
import { forgetCardsLeft, linkedActors, prepareActorLinks, TEXT_VERSION } from "./actorLinks.js";
import { orgRowsCheck } from "./orgRowsCheck.js";
import { areasFromTables, orgRowsReplaced, orgSeats, orgStale, prepareOrgTables } from "./orgTables.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const POSITIONS_ROOT = "organization/positions/";
/** Paths one facts ask names (`workspaceStore/facts.js` `PROPS_ASK_PATHS`). */
const ASK_PATHS = 1_000;
/** An `about.md`, in the words of `ws_rows_abouts` (`workspaceStore/rows.js` `IS_ABOUT`). */
const IS_ABOUT = " AND substr(r.path, -9) = '/about.md'";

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

/** The seats worked out from the notes, with what the tables keep beside them. */
function readSeats(sql, { facts, numbered, actorLinks, areasRootNow }) {
  const areasRoot = areasRootNow();
  // Two path ranges the path index walks: the position notes, and the areas folder's `about.md` notes, each with its
  // text's own version, the one the facts compare (`facts.js`): a row's version can lag a save that landed
  // (`collabReplace.js` `recordVersion` never fails the save).
  const textVersion = hasTable(sql, "objects") ? TEXT_VERSION : "r.etag";
  const under = (prefix, only = "") =>
    all(sql.exec(`SELECT r.id AS id, r.path AS path, COALESCE(r.storage_key, 'notes/' || r.note_id || '.md') AS key, ${textVersion} AS version FROM ws_rows r WHERE r.path >= ? AND r.path < ? AND r.gone = 0 AND r.kind = 'file'${only} ORDER BY r.path`, prefix, prefix.slice(0, -1) + "0"));
  const abouts = (root) => under(root + "/", IS_ABOUT);
  const positionRows = under(POSITIONS_ROOT);
  const cardRows = actorLinks ? abouts("bots") : [];
  const areaRows = abouts(areasRoot);
  const positionPaths = preferFolders([...positionRows, ...areaRows].map((row) => row.path).filter((path) => path.startsWith(POSITIONS_ROOT) && isPositionNotePath(path)));
  const areaPaths = [...positionRows, ...areaRows].map((row) => row.path).filter((path) => path.startsWith(areasRoot + "/") && path.endsWith("/about.md"));
  const props = propsOf(facts, [...positionPaths, ...areaPaths]);
  const positionNotes = positionPaths.filter((path) => props.has(path)).map((path) => ({ path, properties: props.get(path) }));
  const areaNotes = areaPaths
    .filter((path) => props.has(path))
    .map((path) => ({ position: props.get(path).position, area: path.slice(areasRoot.length + 1, -"/about.md".length), metrics: props.get(path).metrics }));
  const unread = areaPaths.filter((path) => !props.has(path));
  const linked = actorLinks && positionNotes.some(({ properties }) => isLinkedActor(properties.kind, properties.actor));
  const cards = linked ? propsOf(facts, cardRows.map((row) => row.path)) : null;
  const actorOf = cards === null ? undefined : linkedActors(sql, { rows: positionRows, cardRows, propsAt: (path) => cards.get(path) });
  const seats = positionsFromNotes(positionNotes, areaNotes, numbered, undefined, actorOf).positions;
  const keys = [...positionRows.filter((row) => isPositionNotePath(row.path)), ...areaRows, ...cardRows].map((row) => row.key).filter((key) => typeof key === "string");
  return { seats, areasRoot, areaNotes, unread, keys };
}

/** One object's chart, over its `facts` (`apps/chart.js`). */
function start(sql, source) {
  const build = () => readSeats(sql, source);
  return {
    /**
     * The seats the notes describe now: `positionsFromNotes` positions. Kept as
     * tables (`orgTables.js`) that a change to one of the notes marks in the same statement, so reading them again costs one
     * row until something changed: a check-in asked for the chart more than thirty times, about 1,600 rows each (2026-12-26).
     */
    seats() {
      if (prepareOrgTables(sql)) return orgSeats(sql, build);
      return hasTable(sql, "ws_rows") ? build().seats : [];
    },
    stale: () => orgStale(sql),
    /** Every area the reader may see with the position it names and its metrics. `unread` is the areas the gateway must open itself. */
    areas(sees) {
      if (!prepareOrgTables(sql)) return null;
      orgSeats(sql, build);
      return areasFromTables(sql, sees);
    },
    /** The tables compared with the notes, now and then, counted only (`orgRowsCheck.js`, SUPA-476). Answers nobody. */
    check(now) {
      if (prepareOrgTables(sql)) orgRowsCheck(sql, build, now);
    },
  };
}

export const organizationChart = Object.freeze({
  prepareLinks: prepareActorLinks,
  prepare: prepareOrgTables,
  start,
  rowsReplaced(sql) {
    forgetCardsLeft(sql);
    orgRowsReplaced(sql);
  },
});
