import { noteProperties } from "../lists/properties.js";
import { mapInBatches } from "../notes/storage.js";
import { listVisibleNoteKeys } from "../notes/visibleKeys.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { readMarkdownForGateway } from "./markdownRead.js";
import { factJobs } from "../tree/facts.js";
import { folderEntries } from "../tree/level.js";
import { organizationPermissions } from "./organizationPermission.js";
import { orgCoreOn } from "./orgCore.js";
import { isLinkedActor, positionOfNote, positionsFromNotes } from "./positionsFromNotes.js";
import { readPublishedChart } from "./publishedChart.js";
import { isPositionNotePath, positionNotePath, preferFolders } from "./positionPaths.js";

const positionsRoot = "organization/positions";

async function open(store, scope, path, markdownReads = false) {
  // An internal read-only caller reads the stored Markdown alone, no editing history (`markdownRead.js`).
  const answer = await (markdownReads ? readMarkdownForGateway : readNoteForGateway)(store, scope, path);
  const etag = /^etag: ([^\r\n]+)/.exec(answer.content?.[0]?.text ?? "")?.[1];
  if (answer.isError || answer.opened?.path !== path || !etag) return null;
  return { opened: answer.opened, properties: noteProperties(answer.opened.text), etag };
}

/** The org chart as this reader sees it, read from the notes (`positionsFromNotes.js`). */
export async function organizationFiles({ store, session, markdownReads = false }) {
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
    const jobs = await factJobs(store).catch(() => null);
    const areasRoot = jobs?.jobs?.areas ?? "areas";
    const areaPaths = await paths(areasRoot, (path) => path.startsWith(areasRoot + "/") && path.endsWith("/about.md"), { only: "abouts" });
    return (await mapInBatches(areaPaths, 8, async ({ key: path }) => {
      const props = (await open(store, scope, path, markdownReads))?.properties;
      return props ? { position: props.position, area: path.slice(areasRoot.length + 1, -"/about.md".length), metrics: props.metrics } : null;
    })).filter(Boolean);
  })());
  const opened = (await mapInBatches(positionNotes, 8, async ({ key: path }) => {
    const note = await open(store, scope, path, markdownReads);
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
