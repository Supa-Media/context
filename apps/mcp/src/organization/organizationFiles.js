import { noteProperties } from "../lists/properties.js";
import { mapInBatches } from "../notes/storage.js";
import { listVisibleNoteKeys } from "../notes/visibleKeys.js";
import { canSee } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { readMarkdownForGateway } from "../notes/markdownRead.js";
import { factJobs } from "../tree/facts.js";
import { folderEntries } from "../tree/level.js";
import { organizationPermissions } from "./organizationPermission.js";
import { orgCoreOn } from "../seats/orgCore.js";
import { isLinkedActor } from "../seats/actorLink.js";
import { positionOfNote, positionsFromNotes } from "./positionsFromNotes.js";
import { readPublishedChart } from "../seats/publishedChart.js";
import { isPositionNotePath, positionNotePath, preferFolders } from "../seats/positionPaths.js";

const positionsRoot = "organization/positions";

async function open(store, scope, path, markdownReads = false) {
  // An internal read-only caller reads the stored Markdown alone, no editing history (`markdownRead.js`).
  const answer = await (markdownReads ? readMarkdownForGateway : readNoteForGateway)(store, scope, path);
  const etag = /^etag: ([^\r\n]+)/.exec(answer.content?.[0]?.text ?? "")?.[1];
  if (answer.isError || answer.opened?.path !== path || !etag) return null;
  return { opened: answer.opened, properties: noteProperties(answer.opened.text), etag };
}

/**
 * Each of `paths`' front matter in one ask of the workspace's object (`ws.facts` `props`, judged there as this
 * reader's reads are, and kept there until a note's text changes): `Map<path, {properties, etag}>`. Only for the
 * gateway's own read-only callers (`markdownReads`), which hand no etag to a client: the etag is the version the
 * facts were read at, as a stored-Markdown read's is the stored object's. A note the facts do not answer for (not on
 * the object, sealed, too long, unparsable) is absent, and the caller opens it as before. Empty where this session
 * does not read the object, or the ask fails.
 *
 * Why (@supa, 2026-12-24): an orient's chart opened every position note and every area's `about.md` one at a time,
 * about a hundred trips to the object for front matter it already keeps parsed.
 */
async function frontMatters(store, paths, markdownReads) {
  const found = new Map();
  if (!markdownReads || typeof store?.objectFacts !== "function" || paths.length === 0) return found;
  for (let at = 0; at < paths.length; at += FACTS_PATHS) {
    const answer = await store.objectFacts({ ask: "props", paths: paths.slice(at, at + FACTS_PATHS) }).catch(() => null);
    for (const row of Array.isArray(answer?.props) ? answer.props : []) {
      if (typeof row?.path !== "string" || row.sealed === true || typeof row.props !== "string" || typeof row.version !== "string" || row.version === "") continue;
      try {
        const properties = JSON.parse(row.props)?.properties;
        // Null-prototype, as `noteProperties` makes it.
        if (properties && typeof properties === "object" && !Array.isArray(properties)) found.set(row.path, { properties: Object.assign(Object.create(null), properties), etag: row.version });
      } catch {
        // Unparsable facts: the note is opened instead.
      }
    }
  }
  return found;
}

/** Paths one facts ask names (`workspaceStore/facts.js` `PROPS_ASK_PATHS`). */
const FACTS_PATHS = 1_000;

/**
 * Every area's position and metrics in one ask of the workspace's object, which keeps them as a table that changes with
 * the notes (`organization/object/orgTables.js`), or null where it does not answer: the areas are listed and read as before.
 */
async function areasTable(store) {
  if (typeof store?.objectFacts !== "function") return null;
  const answer = await store.objectFacts({ ask: "orgAreas" }).catch(() => null);
  return answer?.served === true && typeof answer.areasRoot === "string" && Array.isArray(answer.areas) && Array.isArray(answer.unread) ? answer : null;
}

/**
 * The org chart as this reader sees it, read from the notes (`positionsFromNotes.js`). `tables`: a call that only shows
 * the chart, which may take the areas from the object's table. One that decides or writes by it reads the notes.
 */
export async function organizationFiles({ store, session, markdownReads = false, tables = false }) {
  const numbered = orgCoreOn(store?.env, session?.workspaceSlug);
  const empty = { positions: [], issues: [], canCreate: false };
  if (!hasScope(session, SCOPE_READ)) return empty;
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return { ...empty, issues: ["Organization files are unavailable."] };
  const scope = session.scope ?? "team";
  const { rules, overrides } = privacy;
  // Only the notes themselves are asked for (`tree/level.js` `folderEntries`): a position's note is in the first
  // level of the positions folder or is a folder's `about.md` there, and an area's is an `about.md`. Listing each
  // folder whole read every mail, lesson and task file beside them, on every orient and authority call (@supa,
  // 2026-12-24: 1,000 keys under the areas folder and 260 under positions, about 380 listings in six minutes).
  const paths = async (root, match, narrowing) => {
    const objects = await folderEntries(store, root, narrowing);
    return await listVisibleNoteKeys({ list: async () => ({ objects, truncated: false }) }, scope, rules, overrides, root, match);
  };
  const permissions = await organizationPermissions({ store, session });
  const canCreate = permissions.canCreate(positionNotePath("new-position"));
  // A position is `<slug>/about.md`; a flat `<slug>.md` is still read until it moves, and loses to its folder.
  const positionNotes = preferFolders(await paths(positionsRoot, isPositionNotePath, { depth: 1 }), (each) => each.key);
  // The areas folder does not depend on the positions: read beside the position notes, not after (the console's
  // Organization panel timed out at 30 s on a slow workspace reading the two one after the other). Started by the first
  // valid position note, so a workspace with none reads no areas tree.
  let areaReads = null;
  const startAreaReads = () => (areaReads ??= (async () => {
    const table = tables ? await areasTable(store) : null;
    if (table !== null) {
      // The object judged each page for this reader; judged again here, as a listing's keys are.
      const seen = (path) => typeof path === "string" && canSee(path, scope, rules, overrides);
      const unread = table.unread.filter(seen);
      const front = await frontMatters(store, unread, markdownReads);
      const read = await mapInBatches(unread, 8, async (path) => {
        const props = (front.get(path) ?? (await open(store, scope, path, markdownReads)))?.properties;
        return props ? { position: props.position, area: path.slice(table.areasRoot.length + 1, -"/about.md".length), metrics: props.metrics, path } : null;
      });
      return [...table.areas.filter(({ path }) => seen(path)), ...read.filter(Boolean)].sort((a, b) => (a.path < b.path ? -1 : 1));
    }
    const jobs = await factJobs(store).catch(() => null);
    const areasRoot = jobs?.jobs?.areas ?? "areas";
    const areaPaths = await paths(areasRoot, (path) => path.startsWith(areasRoot + "/") && path.endsWith("/about.md"), { only: "abouts" });
    const kept = await frontMatters(store, areaPaths.map(({ key }) => key), markdownReads);
    return (await mapInBatches(areaPaths, 8, async ({ key: path }) => {
      const props = (kept.get(path) ?? (await open(store, scope, path, markdownReads)))?.properties;
      return props ? { position: props.position, area: path.slice(areasRoot.length + 1, -"/about.md".length), metrics: props.metrics } : null;
    })).filter(Boolean);
  })());
  const keptPositions = await frontMatters(store, positionNotes.map(({ key }) => key), markdownReads);
  const opened = (await mapInBatches(positionNotes, 8, async ({ key: path }) => {
    const fact = keptPositions.get(path);
    // The facts answer only for a note that is not sealed, which is all `noteWritable` reads of an opened note.
    const note = fact ? { ...fact, opened: { path, encrypted: false } } : await open(store, scope, path, markdownReads);
    if (!note) return null;
    // A failure surfaces when it is awaited below, never as an unhandled rejection.
    if (!positionOfNote({ path, properties: note.properties }, numbered).issue) startAreaReads().catch(() => {});
    return { path, properties: note.properties, etag: note.etag, opened: note.opened };
  })).filter(Boolean);
  if (!opened.length) return { ...empty, canCreate };
  const areaNotes = areaReads ? await areaReads : [];
  // Which bot a linked `actor:` means is the object's to say: it holds every card, the ones this reader may not see among
  // them, and knows a card that moved. A second answer worked out here could seat a different bot (SUPA-321).
  const linked = store?.env?.CONTEXT_POSITION_ACTOR_LINKS === "on" && opened.some(({ properties }) => isLinkedActor(properties.kind, properties.actor));
  const held = new Map(((linked ? (await readPublishedChart(store)).seats : null) ?? []).map((seat) => [seat.path, seat.actor ?? null]));
  const { positions, issues, linkIssues } = positionsFromNotes(opened, areaNotes, numbered, (note) => ({
    etag: note.etag,
    noteWritable: permissions.noteWritable(note.opened),
  }), (note) => held.get(note.path) ?? null);
  return { positions, issues, ...(linkIssues.length ? { linkIssues } : {}), canCreate };
}
