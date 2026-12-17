import { noteProperties } from "../lists/properties.js";
import { mapInBatches } from "../notes/storage.js";
import { listVisibleNoteKeys } from "../notes/visibleKeys.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { factJobs } from "../tree/facts.js";
import { servedListingStore } from "../tree/served.js";
import { organizationPermissions } from "./organizationPermission.js";
import { orgCoreOn } from "./orgCore.js";
import { canonicalPositionIds, positionNumber } from "./positionIds.js";
import { isPositionNotePath, positionNotePath, positionSlugOf, preferFolders } from "./positionPaths.js";

const positionsRoot = "organization/positions";
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const field = (value) => typeof value === "string" && value.trim() ? value.trim() : null;

async function open(store, scope, path) {
  const answer = await readNoteForGateway(store, scope, path);
  const etag = /^etag: ([^\r\n]+)/.exec(answer.content?.[0]?.text ?? "")?.[1];
  if (answer.isError || answer.opened?.path !== path || !etag) return null;
  return { opened: answer.opened, properties: noteProperties(answer.opened.text), etag };
}

function removeCycles(positions) {
  const visited = new Set();
  const cyclic = new Set();
  for (const id of positions.keys()) {
    const trail = new Set();
    let next = id;
    while (positions.has(next) && !visited.has(next) && !trail.has(next)) {
      trail.add(next);
      next = positions.get(next).parent;
    }
    if (trail.has(next)) {
      let member = next;
      do {
        cyclic.add(member);
        member = positions.get(member).parent;
      } while (member !== next);
    }
    for (const member of trail) visited.add(member);
  }
  for (const id of cyclic) positions.delete(id);
  return cyclic.size > 0;
}

/** Project readable notes for display. Authority continues to come from the published chart. */
export async function organizationFiles({ store, session }) {
  const numbered = orgCoreOn(store?.env, session?.workspaceSlug);
  const empty = { positions: [], issues: [], canCreate: false };
  if (!hasScope(session, SCOPE_READ)) return empty;
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return { ...empty, issues: ["Organization files are unavailable."] };
  const scope = session.scope ?? "team";
  const { rules, overrides } = privacy;
  const served = servedListingStore(store);
  // The slash makes the logical tree request only this subtree.
  const listing = { list: (options) => served.list({ ...options, prefix: options.prefix + "/" }) };
  const paths = (root, match) => listVisibleNoteKeys(listing, scope, rules, overrides, root, match);
  const permissions = await organizationPermissions({ store, session });
  const canCreate = permissions.canCreate(positionNotePath("new-position"));
  // A position is `<slug>/about.md`; a flat `<slug>.md` is still read until it moves, and loses to its folder.
  const positionNotes = preferFolders(await paths(positionsRoot, isPositionNotePath), (each) => each.key);
  // The areas folder and its notes do not depend on the positions: read them beside the position notes, not after
  // (the console's Organization panel timed out at 30 s on a slow workspace reading the two one after the other).
  // Started by the first valid position note, so no valid position means no areas tree read.
  let areaReads = null;
  const startAreaReads = () => (areaReads ??= (async () => {
    const jobs = await factJobs(store).catch(() => null);
    const areasRoot = jobs?.jobs?.areas ?? "areas";
    const areaNotes = await paths(areasRoot, (path) => path.startsWith(areasRoot + "/") && path.endsWith("/about.md"));
    return mapInBatches(areaNotes, 8, async ({ key: path }) => {
      const props = (await open(store, scope, path))?.properties;
      return props ? { position: props.position, area: path.slice(areasRoot.length + 1, -"/about.md".length), metrics: props.metrics } : null;
    });
  })());
  const positions = new Map();
  const duplicates = new Set();
  const issues = new Set();
  const candidates = await mapInBatches(positionNotes, 8, async ({ key: path }) => {
    const note = await open(store, scope, path);
    if (!note) return null;
    const { properties: props, etag } = note;
    const filename = positionSlugOf(path);
    const named = Object.hasOwn(props, "id") ? field(props.id) : filename;
    // Under CONTEXT_ORG_CORE a numbered position's permanent ID is its `pos:` (pos-N); its slug stays an alias.
    const pos = numbered && Object.hasOwn(props, "pos") ? positionNumber(props.pos) : undefined;
    if (pos === null) {
      issues.add("A position note has an invalid pos number.");
      return null;
    }
    const id = pos ?? named;
    const title = field(props.title) ?? id;
    const actor = field(props.actor);
    const parent = field(props.reports_to);
    if (
      !slug.test(id ?? "") || !["bot", "human"].includes(props.kind) ||
      (Object.hasOwn(props, "actor") && !actor) || (parent && !slug.test(parent))
    ) {
      issues.add("A position note has invalid properties.");
      return null;
    }
    // Answered early after all (duplicates, cycles), the area reads are dropped; a failure is not an unhandled rejection.
    startAreaReads().catch(() => {});
    return {
      id, title, kind: props.kind, actor, parent, areas: [], metrics: [], path, etag,
      noteWritable: permissions.noteWritable(note.opened),
      ...(pos ? { aliases: [named] } : {}),
    };
  });
  for (const position of candidates.filter(Boolean)) {
    if (positions.has(position.id)) duplicates.add(position.id);
    positions.set(position.id, position);
  }
  if (duplicates.size) issues.add("Position notes use duplicate IDs.");
  for (const id of duplicates) positions.delete(id);
  // `reports_to` and an area's `position:` may name either form; both resolve to the permanent ID.
  const canonical = canonicalPositionIds([...positions.values()]);
  if (canonical.collisions) issues.add("Position IDs and aliases collide.");
  for (const position of positions.values()) position.parent = canonical.of(position.parent);
  if (removeCycles(positions)) issues.add("Position notes contain a reporting cycle.");
  for (const position of positions.values()) {
    if (!positions.has(position.parent)) position.parent = null;
  }
  if (!positions.size) return { ...empty, issues: [...issues], canCreate };

  const areas = (await startAreaReads())
    .filter(Boolean)
    .map(({ position, area, metrics }) => ({ id: canonical.of(position), area, metrics }))
    .filter(({ id }) => positions.has(id));
  for (const area of areas) {
    const position = positions.get(area.id);
    position.areas.push(area.area);
    const metrics = Array.isArray(area.metrics) ? area.metrics : [area.metrics];
    position.metrics = [...new Set([...position.metrics, ...metrics.map(field).filter(Boolean)])];
  }
  return {
    positions: [...positions.values()].sort((a, b) => a.id.localeCompare(b.id)),
    issues: [...issues],
    canCreate,
  };
}
