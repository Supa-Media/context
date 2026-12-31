/**
 * What a workspace object's notes say about themselves: each note's links and
 * its props (front matter, inline tags, first heading, first paragraph, line
 * count), kept in the object beside the text they are read from (decided by
 * the owner, 2026-11-02; `docs/decisions/storage-and-credentials/facts-in-objects.md`).
 *
 * The control plane kept these for every workspace (`apps/convex/functions/lib/nodes/facts.ts`), filled by a chain
 * that read each changed note back out of the bucket. A workspace whose notes live in its object already holds the
 * text, so here the facts are a cache of it: read again whenever a note's stored etag differs from the one its facts
 * were read at, at the moment somebody asks, so an answer is never older than the text. Nothing here is the only copy
 * of anything; dropping both tables loses nothing.
 *
 * Parsed by the same `linkRowsOf` and `propsOf` the control plane runs (`tree/links.js`, `tree/props.js`), so the two
 * agree on what a note links to and what a List shows. A link is kept by the note's key, never its path: a move is a
 * row change, and a note's links follow it without a write here, exactly as the control plane renames `source`. A note
 * with a relative link also keeps the place it was read at (`place`), and is read again once it stands elsewhere: the
 * same text names other notes from there (SUPA-378). Only with `followsMoves`, the move log's switch: without the log,
 * the place a link was read at is how a repair still finds a moved note.
 *
 * Every answer is judged by the caller's `sees` (the object's `canSee` over its own rows and rules,
 * `workspaceStore/serve.js`): a note the reader may not see is never named, and a hidden seed answers what a missing
 * one does.
 */

import { etagHex } from "../../../../packages/shared/src/texContract/objectEtag.cjs";
import { queryFolderFacts } from "./noteQuery.js";
import { matchedQuery } from "./matchedQuery.js";
import { offerQuery } from "./offerQuery.js";
import { linkRowsOf } from "../tree/links.js";
import { bareNameOf } from "../tree/links.js";
import { isRelativeKey, linkCounts } from "../moves/linkReplay.js";
import { propsOf } from "../tree/props.js";
import { resolveNeighbors } from "../tree/neighbors.js";
import { indexableText, isEncryptedNote } from "../encryption/format.js";
import { isIndexableNote } from "../search/indexable.js";
import { isWorkspaceObjectKey } from "./api.js";
import { chaosExtraOf } from "../tree/chaosExtra.js";
import { heldFolderJobs, folderSurvey } from "./jobsAnswer.js";
import { botCardFacts } from "./botCardFacts.js";
import { areaUseAsk } from "./areaUse.js";
import { dateFactAsks } from "./dateFacts.js";
import { INDEX_BYTES } from "../../../../packages/sdk/workspaceIndex.js";
import { indexCatalog } from "../apps/indexCatalog.js";
import { appFacts } from "../apps/bindings/facts.js";
import { appDb } from "../apps/objectDb.js";
import { notePropertiesOf } from "./noteProperties.js";
import { readBudget, sizeOf } from "./readBudget.js";
import { folderRanges } from "./folderRanges.js";
import { ReadLimit } from "./readLimit.js";
import { underHiddenRoot } from "./treeOps.js";
import { positionNumberAsks } from "./positionNumbers.js";
import { SWEEP_KEYS, noteIndex } from "./noteIndex.js";
import { moveLinks, unreadNotes } from "./moveLinks.js";
import { readWorkspaceIndex } from "./workspaceIndex.js";
import { workspaceMailIndex } from "./mailIndex.js";

/** Paths one props ask names: a folder or list read's in one call (`tree/facts.js` `OBJECT_PROPS_REQUEST_PATHS`). */
export const PROPS_ASK_PATHS = 1_000;
/** Renamed paths one links ask answers (the control plane's `MOVE_RENAMES_CAP`). */
export const LINK_ASK_NAMES = 2_000;
/** More notes without facts than this and a move reads every note (the control plane's `MOVE_UNPARSED_CAP`). */
export const UNPARSED_CAP = 500;
/** Bytes of props one note keeps; past it, the note has no props and counts as unparsed (`PROPS_BYTES`). */
export const PROPS_BYTES = 32_000;
/** Links one note keeps; past it, the note counts as unparsed so a move still reads it (`FACT_RECORD_ROWS`). */
export const LINK_ROWS = 2_000;
/** Link rows one side of a neighbors answer reads (`NEIGHBOR_READ_ROWS`). */
export const NEIGHBOR_ROWS = 4_000;
/** Notes one ask reads again before it answers; past it, the ask is not served and the control plane answers. */
export const READ_BUDGET = 2_000;
/** Longest path an ask may name. */
const PATH_LENGTH = 4096;
// Bound synchronous parsing on the write path. For larger bodies, invalidate
// both caches inside the transaction. The first interested read rebuilds them.
const EAGER_BYTES = 1024 * 1024;
// A long relative prefix can expand into every target. Limit the transient
// JSON and UTF-8 copies used for hashing. Beyond this, compare the rows.
const LINK_STAMP_CHARS = 256 * 1024;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_facts (
    key TEXT PRIMARY KEY,
    etag TEXT NOT NULL,
    props TEXT,
    sealed INTEGER NOT NULL DEFAULT 0,
    whole INTEGER NOT NULL DEFAULT 1,
    place TEXT,
    links_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ws_links (key TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ws_facts_unlisted ON ws_facts (key) WHERE whole = 0`,
  `CREATE INDEX IF NOT EXISTS ws_links_key ON ws_links (key)`,
  `CREATE INDEX IF NOT EXISTS ws_links_target ON ws_links (kind, target)`,
];

/** Thrown for an ask the object will not answer. */
export class FactAskRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "FactAskRefused";
  }
}

const NOT_SERVED = Object.freeze({ served: false });
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** Whether a text holds a link read from its own folder. Parsed only where one could be: most notes hold no `./`. */
const holdsRelativeLink = (text) => (text.includes("./") || text.includes("%2F") || text.includes("%2f")) && [...linkCounts(text).keys()].some(isRelativeKey);
/** The key a row's text is stored at, as `ws.read` finds it. */
const KEY = "COALESCE(r.storage_key, CASE WHEN r.note_id IS NULL THEN NULL ELSE 'notes/' || r.note_id || '.md' END)";

function pathList(value, cap) {
  if (!Array.isArray(value) || value.length > cap) throw new FactAskRefused(`an ask names at most ${cap} paths`);
  if (!value.every((entry) => typeof entry === "string" && entry !== "" && entry.length <= PATH_LENGTH)) throw new FactAskRefused("not a path");
  return [...new Set(value)];
}

/**
 * The facts half of a workspace object. `sql` is the object's SQLite; `objects` is its key store
 * (`texStore/objects.js`), whose `objects` table the stale check joins.
 */
export function workspaceFacts(sql, objects, { followsMoves = false, catalog = indexCatalog, apps = appFacts } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  if (all(sql.exec("SELECT 1 FROM pragma_table_info('ws_facts') WHERE name = 'place'")).length === 0) {
    sql.exec("ALTER TABLE ws_facts ADD COLUMN place TEXT");
    // Read before their place was kept: an empty one is nowhere a note stands, so each is read again once it is asked for.
    sql.exec("UPDATE ws_facts SET place = '' WHERE key IN (SELECT key FROM ws_links WHERE kind = 'path')");
  }

  if (all(sql.exec("SELECT 1 FROM pragma_table_info('ws_facts') WHERE name = 'counts_tasks'")).length === 0) {
    sql.exec("ALTER TABLE ws_facts ADD COLUMN counts_tasks INTEGER");
    // full-scan-ok: once per object, when the column is added. Meeting notes read before their to-dos were counted: at no etag, each is read again once asked for.
    sql.exec(`UPDATE ws_facts SET etag = '' WHERE props LIKE '%"type":"meeting"%'`);
  }

  if (all(sql.exec("SELECT 1 FROM pragma_table_info('ws_facts') WHERE name = 'links_at'")).length === 0) {
    sql.exec("ALTER TABLE ws_facts ADD COLUMN links_at TEXT");
  }

  /**
   * Every live note row, later rows winning a path: `{path, key, etag, parsed, whole, at}`; with `where`, only those.
   * `+` keeps the sort from choosing the index on the time, which would read every note to find the few asked for.
   */
  function notes(where = "", ...binds) {
    const found = all(
      sql.exec(
        `SELECT r.path AS path, r.note_id AS noteId, ${KEY} AS key, o.etag AS etag, o.size AS size, f.etag AS parsed, f.whole AS whole, f.place AS place, r.at AS at
         FROM ws_rows r
         LEFT JOIN objects o ON o.key = ${KEY}
         LEFT JOIN ws_facts f ON f.key = ${KEY}
         WHERE r.gone = 0 AND r.kind = 'file' AND r.path LIKE '%.md' ${where}
         ORDER BY ${where === "" ? "" : "+"}r.at`,
        ...binds,
      ),
    );
    const byPath = new Map();
    for (const note of found) byPath.set(note.path, note);
    return byPath;
  }

  /** The live notes under these folders, or every one where a folder's name can't be looked up; counted against the ask's allowance. */
  function notesUnder(folders) {
    const under = folderRanges(folders);
    work.scan(under);
    if (under !== null) return notes(under.where, ...under.binds);
    // note-walk-ok: A folder whose name SQLite can't fold has no index to be found by; `work.scan` refuses it past the ask's allowance.
    return notes();
  }

  const local = (note) => typeof note.key === "string" && isWorkspaceObjectKey(note.key) && typeof note.etag === "string";
  /** Where this note's relative links were read from, when it has any: elsewhere now, they name other notes. */
  const movedSince = (note) => followsMoves && typeof note.place === "string" && note.place !== note.path;
  const stale = (note) => local(note) && (note.parsed !== note.etag || movedSince(note));
  /** Facts a reader can trust for this note: read at its current text, and not cut short. */
  const parsed = (note) => local(note) && note.parsed === note.etag && !movedSince(note) && Number(note.whole) === 1;

  // The ordered link projection has its own stamp on the facts row. A
  // property edit usually changes none of it. Bind the stamp to the version
  // and place too so an older writer updating just those fields invalidates it.
  const oldLinks = (key, limit = -1) => all(sql.exec("SELECT rowid AS id, kind, target FROM ws_links WHERE key = ? LIMIT ?", key, limit));
  function keepLinks(key, links, version, place, previous) {
    if (!links.length) {
      sql.exec("DELETE FROM ws_links WHERE key = ?", key);
      return null;
    }
    let stamp = null;
    if (links.reduce((sum, [, target]) => sum + target.length, 0) <= LINK_STAMP_CHARS) {
      const digest = etagHex(new TextEncoder().encode(JSON.stringify(links)));
      stamp = version + ":" + (place ?? "") + ":" + digest;
      const same = sql.exec(
        "SELECT 1 FROM ws_facts WHERE key = ? AND etag != '' AND links_at = etag || ':' || coalesce(place, '') || ':' || ?",
        key, digest,
      );
      if (all(same).length) return stamp;
    }

    // A cold stamp or a changed target costs at most one note's old rows.
    // linkRowsOf emits each (kind, target) once. Keep common rows in place.
    const pending = new Map(links.map(pair => [pair[0] + ":" + pair[1], pair]));
    for (const row of previous ?? oldLinks(key)) {
      if (!pending.delete(row.kind + ":" + row.target)) sql.exec("DELETE FROM ws_links WHERE rowid = ?", row.id);
    }
    for (const [kind, target] of pending.values()) sql.exec("INSERT INTO ws_links (key, kind, target) VALUES (?, ?, ?)", key, kind, target);
    return stamp;
  }

  function derive(note, found) {
    const text = new TextDecoder().decode(found.body);
    const props = propsOf(text);
    // An encrypted note's links are inside its ciphertext: none kept, which is what a rewrite does with it too.
    const plain = indexableText(text);
    // A first save can precede its tree row. Cache the fields now, but leave
    // the shared etag stale until we can resolve links against the real path.
    const links = note.path ? linkRowsOf(note.path, plain) : [];
    const json = props === null ? null : JSON.stringify(props);
    const whole = links.length <= LINK_ROWS && (json === null || json.length <= PROPS_BYTES);
    return { props, plain, links, json, whole };
  }

  // A preview uses the same completeness rules as a repair, without updating the cache.
  const work = readBudget(sql, objects);
  function preview(note) {
    work.repair(note);
    const found = objects.get(note.key, {});
    if (!found?.body || found.etag !== note.etag) return null;
    const { whole, props } = derive(note, found);
    return whole ? props : null;
  }

  /** Read one note's text and keep what it says. */
  function read(note, saved, repair) {
    const projectRepair = saved === undefined && !repair ? work.repair(note) : null;
    repair ??= projectRepair;
    const found = saved === undefined ? objects.get(note.key, {}) : saved;
    // Read repairs run outside a save transaction. If interrupted, a move
    // back to the former path must not make half-replaced links look current.
    // Move candidates also use whole=0 to include unparsed sources.
    const markStale = () => {
      if (saved === undefined) sql.exec("UPDATE ws_facts SET etag = '', whole = 0 WHERE key = ? AND (etag != '' OR whole != 0)", note.key);
    };
    const previous = repair ? oldLinks(note.key, repair.left + 1) : undefined;
    if (repair && (repair.left -= previous.length) < 0) {
      if (projectRepair) throw new ReadLimit("retry_query");
      return;
    }
    if (found === null || found.body === undefined) {
      markStale();
      sql.exec("DELETE FROM ws_links WHERE key = ?", note.key);
      sql.exec("DELETE FROM ws_facts WHERE key = ?", note.key);
      return;
    }
    const { props, plain, links, json, whole } = derive(note, found);
    // Reserve the entire replacement before changing anything. The next
    // query can restart at this note without observing a partial repair.
    if (repair && (repair.left -= Math.min(links.length, LINK_ROWS)) < 0) {
      if (projectRepair) throw new ReadLimit("retry_query");
      return;
    }
    markStale();
    const place = note.path && holdsRelativeLink(plain) ? note.path : null;
    const version = note.path ? found.etag : "";
    const stamp = keepLinks(note.key, links.slice(0, LINK_ROWS), version, place, previous);
    sql.exec(
      `INSERT INTO ws_facts (key, etag, props, sealed, whole, place, links_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET etag = excluded.etag, props = excluded.props, sealed = excluded.sealed, whole = excluded.whole, place = excluded.place, links_at = excluded.links_at`,
      note.key,
      version,
      whole ? json : null,
      props === null ? 1 : 0,
      whole ? 1 : 0,
      place,
      stamp,
    );
    note.place = place;
    note.parsed = found.etag;
    note.etag = found.etag;
    note.whole = whole ? 1 : 0;
    return props;
  }

  // The cache can omit a large property or too many links. Recover only
  // the exact authorized version, without marking truncated links complete.
  function uncached(note) {
    const value = objects.get(note.key, {});
    if (!value?.body || value.etag !== note.etag) return undefined;
    return propsOf(new TextDecoder().decode(value.body));
  }

  /** Read again every note whose text changed, up to the budget. Whether all are current now. */
  function catchUp(byPath, budget = READ_BUDGET) {
    let left = budget;
    for (const note of byPath.values()) {
      if (!stale(note)) continue;
      if (left === 0) return false;
      read(note);
      left -= 1;
    }
    // Facts of a key no longer stored go with it.
    sql.exec("DELETE FROM ws_facts WHERE key NOT IN (SELECT key FROM objects)");
    sql.exec("DELETE FROM ws_links WHERE key NOT IN (SELECT key FROM ws_facts)");
    return true;
  }

  /** Paths of live notes whose links name `target` as `kind`, at most `cap`. */
  function pointing(byKey, kind, target, cap = Infinity) {
    const keys = all(sql.exec(`SELECT DISTINCT key FROM ws_links WHERE kind = ? AND target = ?${Number.isFinite(cap) ? " LIMIT ?" : ""}`, kind, target, ...(Number.isFinite(cap) ? [cap] : [])));
    return keys.map((row) => byKey.get(row.key)).filter((path) => typeof path === "string");
  }

  function keyed(byPath) {
    const byKey = new Map();
    for (const note of byPath.values()) if (typeof note.key === "string") byKey.set(note.key, note.path);
    return byKey;
  }

  /** Every note's facts current, or `false` when more changed than one ask reads. */
  const current = () => {
    const byPath = notes();
    return catchUp(byPath) ? byPath : null;
  };

  const jobsFor = (folderSees) => heldFolderJobs(sql, folderSees);

  const propertiesOf = notePropertiesOf({ sql, stale, parsed, read, preview });
  // What each app answers here and keeps in the index (`apps/objectFacts.js`).
  const started = apps.start({ db: appDb(sql), notes, notesUnder, parsed, stale, read, propertiesOf, work, jobs: () => jobsFor(() => true).jobs, isHidden: underHiddenRoot, isSealed: isEncryptedNote, tooMuch: (code) => new ReadLimit(code) });
  // Which notes hold an id, and each app's columns, kept as they change (`noteIndex.js`, SUPA-310, SUPA-474).
  const unread = unreadNotes(sql);
  const index = noteIndex({ sql, objects, read, unread, apps: started.indexes, work, filters: catalog.filters, values: catalog.values });
  const { served, lists, answersOf } = started.serve(index);
  const linksOfMove = moveLinks({ sql, index, unread, read, sweep: SWEEP_KEYS });

  const folderQuery = (anywhere = false) => queryFolderFacts({ anywhere, sql, key: KEY, read, stale, parsed, sources: started.sources, uncached, repairLimit: 2 * LINK_ROWS });

  return work.guard({
    queryNotes: folderQuery(),
    // Its own reading of facts: the one above keeps a single folder's order, which a short list would push out.
    queryMatched: matchedQuery({ index, columns: catalog.values ?? [], queryNotes: folderQuery() }),
    queryOffer: offerQuery({ index, catalog, queryNotes: folderQuery(true) }),
    /** Called inside the body transaction, never from the private Tex store. */
    bodySaved(key, saved) {
      if (!key.startsWith("notes/") || !isWorkspaceObjectKey(key)) return;
      if (saved && saved.body.byteLength > EAGER_BYTES) return read({ key }, null);
      const path = saved ? index.liveNote(key)?.path : undefined;
      read({ key, path }, saved);
    },
    /** Read again every note whose links may have changed, for the move log's sweep (`linkSweep.js`): whether all are current. */
    linkIndexCurrent: () => current() !== null,
    // A note's text changed or went (the object's `onPut` / `onDelete`, `workspaceStore.js`): its index row is read again.
    noteIndexNoted: index.noted,
    // `dates` and `dateGaps`: what a note's date properties are filled from (`dateFacts.js`).
    ...dateFactAsks({ sql, key: KEY, notes, current, catchUp, parsed, stale, read }),
    ...served,
    // The names of what each app answers above, which is all of this an app is handed (`apps/objectHost.js`).
    answersOf,
    // `workspaceIndex`: an app's declared list over the whole workspace (`workspaceIndex.js`).
    workspaceIndex: readWorkspaceIndex({ sql, catalog, index, lists, stale, parsed, read }),
    // `positionNext`, `positionHeld`: the org chart's permanent position numbers (`positionNumbers.js`).
    ...positionNumberAsks({ sql, notes, stale, parsed, read }),
    // `botCard`: which bot a check-in is for, over every card here (`botCardFacts.js`, SUPA-365).
    ...botCardFacts({ sql, objects, notes, parsed, stale, local, read, areasRoot: () => jobsFor(() => true).jobs.areas }),
    // `areaUse`: how much of Areas is used here, in numbers (`areaUse.js`, SUPA-553).
    ...areaUseAsk({ sql, notesUnder, propertiesOf, areasRoot: () => jobsFor(() => true).jobs.areas }),
    // `mail`: every note the reader may see that holds mail, for the app's Mail page (`mailIndex.js`).
    ...workspaceMailIndex(sql, objects),

    /**
     * Unfiltered rows for the control plane's readers (`OBJECT_FACT_ROW_ASKS`).
     * - `props` with `paths`: `{props: [{path, version, sealed, props}]}`, a note without facts absent.
     * - `links`: `{links: [[source, kind, target]], unparsed}`, every link of every live note, at their paths now.
     * - `chaos`: `{extras: [{path, lines, exempt, review}]}`, the notes the score needs more than a key for.
     * - `candidates` with `sources` and `names`: a move's link candidates, as the `links` ask answers them, unfiltered.
     * - `linking` with `paths`: `{linking: [path]}`, the named notes that hold links of their own (the control plane's
     *   `nodeLinkSources.linking`), and every named note whose facts cannot be trusted, so a move still reads it.
     * - `neighborRows` with `path`: `{rows: {present, current, links, byPath, byName}}`, that note's links and the notes
     *   pointing at it by path and by bare name, unfiltered (the control plane's `nodeFacts.neighbors`).
     * - `jobs`: `{served, jobs, roots}`, which folder does each built-in job and the root folder names, unfiltered (the
     *   control plane's `folderJobsOf`), for the barrier's job lens once Convex's copy of the tree has stopped (SUPA-93).
     * - `moveLinks`: `{links: {pointing, unparsed, shared, areas} | null}`, all a move's link rewrite needs, each looked
     *   up in an index rather than from every note (`moveLinks.js`).
     * `{served: false}` when more changed than one ask reads.
     */
    rows(fields) {
      if (fields.ask === "jobs") return this.jobs(fields, () => true, () => true);
      if (fields.ask === "props") return { served: true, ...this.props({ paths: fields.paths }, () => true) };
      if (fields.ask === "candidates") return this.links({ sources: fields.sources, names: fields.names }, () => true);
      if (fields.ask === "moveLinks") return { served: true, links: linksOfMove(fields) };
      if (fields.ask === "linking") return { served: true, linking: this.linking({ paths: fields.paths }) };
      if (fields.ask === "neighborRows") return this.neighborRows({ path: fields.path });
      const byPath = current();
      if (byPath === null) return NOT_SERVED;
      if (fields.ask === "links") {
        const byKey = keyed(byPath);
        const links = [];
        for (const row of all(sql.exec("SELECT key, kind, target FROM ws_links ORDER BY key"))) {
          const source = byKey.get(row.key);
          if (typeof source === "string") links.push([source, row.kind, row.target]);
        }
        return { served: true, links, unparsed: [...byPath.values()].filter((note) => !parsed(note)).length };
      }
      if (fields.ask === "chaos") {
        const extras = [];
        for (const note of byPath.values()) {
          if (!parsed(note)) continue;
          const row = all(sql.exec("SELECT props FROM ws_facts WHERE key = ?", note.key))[0];
          const extra = chaosExtraOf(note.path, row?.props ?? null);
          if (extra !== null) extras.push({ path: note.path, ...extra });
        }
        return { served: true, extras };
      }
      throw new FactAskRefused("not a facts ask");
    },

    /**
     * `{ask: "props", paths}`: each named note the reader may see, with its props (`propsOf` as JSON) at the
     * version they were read at; a sealed note's props are `null`; a note with no facts is absent.
     */
    props({ paths, folderListing = false, projectList = false }, sees) {
      let remaining = 4 * 1024 * 1024;
      const asked = pathList(paths, PROPS_ASK_PATHS);
      const props = [];
      let bytes = INDEX_BYTES;
      function append(row) {
        if (projectList && (bytes -= sizeOf(row) + 1) < 0) throw new ReadLimit();
        props.push(row);
      }
      for (const path of asked) {
        const note = notes("AND r.path = ?", path).get(path);
        // Judged before it is read, so a path the reader may not see is never read.
        if (!note || !sees(path)) continue;
        if (stale(note)) read(note);
        if (!parsed(note)) {
          // A single missing note prevents a folder page from drawing at all.
          // Bound both input and serialized output across this batch.
          if (!folderListing || !local(note) || stale(note) || Number(note.whole) !== 0 ||
              !Number.isSafeInteger(note.size) || note.size < 0 || note.size > remaining) continue;
          remaining -= note.size;
          const facts = uncached(note);
          if (facts === undefined) continue;
          const json = facts === null ? null : JSON.stringify(facts);
          if (json !== null && (remaining -= new TextEncoder().encode(json).length) < 0) continue;
          append({ path, ...(note.noteId && facts !== null ? { noteId: note.noteId } : {}), version: note.etag, sealed: facts === null, props: json });
          continue;
        }
        const row = all(sql.exec("SELECT props, sealed FROM ws_facts WHERE key = ?", note.key))[0];
        if (!row) continue;
        append({ path, ...(note.noteId && !Number(row.sealed) ? { noteId: note.noteId } : {}), version: note.etag, sealed: Number(row.sealed) === 1, props: row.props ?? null });
      }
      return { served: true, props };
    },

    /**
     * Which of `paths` hold links of their own, read at their current text: what a move's rewrite asks of the notes
     * it moved, whose relative links change with them. A named note whose facts cannot be trusted (its text is
     * elsewhere, or it holds more than one note keeps) is answered as linking, so it is read rather than skipped.
     * Unfiltered: only the control plane's readers ask it, and they judge every path.
     */
    linking({ paths }) {
      const asked = pathList(paths, LINK_ASK_NAMES);
      const found = [];
      for (const path of asked) {
        const note = notes("AND r.path = ?", path).get(path);
        if (!note) continue;
        if (stale(note)) read(note);
        if (!parsed(note) || all(sql.exec("SELECT 1 AS one FROM ws_links WHERE key = ? LIMIT 1", note.key)).length > 0) found.push(path);
      }
      return found;
    },

    /**
     * `{ask: "links", sources, names}`: the notes pointing at what a move renamed, by path or bare name, and every
     * note whose facts cannot be trusted (`unparsed`: its text is elsewhere, or it holds more than one note keeps).
     * `candidates: null` past `UNPARSED_CAP`, and the rewrite reads every note.
     */
    links({ sources, names }, sees) {
      const paths = pathList(sources, LINK_ASK_NAMES);
      const bare = pathList(names, LINK_ASK_NAMES);
      if (paths.length + bare.length > LINK_ASK_NAMES) throw new FactAskRefused(`an ask names at most ${LINK_ASK_NAMES} paths`);
      const byPath = notes();
      if (!catchUp(byPath)) return NOT_SERVED;
      const unparsed = [...byPath.values()].filter((note) => !parsed(note)).map((note) => note.path);
      if (unparsed.length > UNPARSED_CAP) return { served: true, candidates: null };
      const byKey = keyed(byPath);
      const found = new Set();
      for (const target of paths) for (const path of pointing(byKey, "path", target)) found.add(path);
      for (const target of bare) for (const path of pointing(byKey, "name", target)) found.add(path);
      return { served: true, candidates: { pointing: [...found].filter(sees), unparsed: unparsed.filter(sees) } };
    },

    /**
     * The rows a neighbors answer is resolved from, unfiltered, in the control plane's `nodeFacts.neighbors` shape:
     * the control plane judges each path itself (`lib/nodes/gatewayFacts.ts`), when it answers for a reader the
     * object is behind for.
     */
    neighborRows({ path }) {
      const [seed] = pathList([path], 1);
      const byPath = notes();
      if (!catchUp(byPath)) return NOT_SERVED;
      const byKey = keyed(byPath);
      const own = byPath.get(seed) ?? null;
      const links = own === null ? [] : all(sql.exec("SELECT kind, target FROM ws_links WHERE key = ? LIMIT ?", own.key, NEIGHBOR_ROWS));
      return {
        served: true,
        rows: {
          present: own !== null,
          current: own !== null && parsed(own),
          links: links.map(({ kind, target }) => ({ kind, target })),
          byPath: pointing(byKey, "path", seed, NEIGHBOR_ROWS),
          byName: pointing(byKey, "name", bareNameOf(seed), NEIGHBOR_ROWS),
        },
      };
    },

    /**
     * `{ask: "neighbors", path}`: that note's links and backlinks among the notes the reader may see
     * (`tree/neighbors.js`). A seed the reader may not see answers exactly what a missing one does, after the same work.
     */
    neighbors({ path }, sees) {
      const [seed] = pathList([path], 1);
      const byPath = notes();
      if (!catchUp(byPath)) return NOT_SERVED;
      const visible = new Set();
      for (const note of byPath.keys()) if (isIndexableNote(note) && sees(note)) visible.add(note);
      const byKey = keyed(byPath);
      const own = byPath.get(seed) ?? null;
      const links = own === null ? [] : all(sql.exec("SELECT kind, target FROM ws_links WHERE key = ? LIMIT ?", own.key, NEIGHBOR_ROWS));
      const rows = {
        links: links.map(({ kind, target }) => ({ kind, target })),
        byPath: pointing(byKey, "path", seed, NEIGHBOR_ROWS),
        byName: pointing(byKey, "name", bareNameOf(seed), NEIGHBOR_ROWS),
      };
      // Resolved either way, so a hidden seed costs what a visible one does.
      const found = resolveNeighbors(seed, rows, visible);
      if (!visible.has(seed)) return { served: true, neighbors: { links: [], backlinks: [], complete: true } };
      return { served: true, neighbors: { ...found, complete: parsed(own) } };
    },

    /**
     * `{ask: "jobs"}`: which folder does each built-in job, and the root folders, as the reader may see them
     * (`jobsAnswer.js`, Convex's `gatewayFacts` `jobs` branch). `folderSees` is the reader's `folderVisibleAtScope`.
     */
    jobs: (_fields, _sees, folderSees) => jobsFor(folderSees),
    folderSurvey: (_fields, _sees, folderSees) => folderSurvey(sql, folderSees),
  }, ["workspaceIndex", ...apps.budgeted]);
}

/**
 * The asks a workspace object answers itself. Every other ask is the control plane's. `forwarding` is answered from
 * the ledger copy beside these (`forwardingRows.js`), not from the notes.
 */
export const OBJECT_FACT_ASKS = new Set(["queryNotes", "props", "links", "neighbors", "jobs", "folderSurvey", "forwarding", "dates", "dateGaps", "rememberZone", "appsOff", "mail", "positionNext", "positionHeld", "botCard", "areaUse", "orgAreas", "workspaceIndex", ...appFacts.asks]);

/**
 * The asks the control plane's own readers make through the door (`ws.facts.rows`): unfiltered, like the control
 * plane's internal queries they stand in for (`nodeFacts.propsAt`, `nodeFacts.page`, `nodeChaos.extras`,
 * `nodeFacts.neighbors`, `nodeLinkSources.linking`), because
 * every caller judges each path itself. Never sent on a person's behalf by the gateway.
 */
export const OBJECT_FACT_ROW_ASKS = new Set(["props", "links", "chaos", "candidates", "linking", "neighborRows", "moveLinks", "jobs"]);
