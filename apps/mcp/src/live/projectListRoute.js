/**
 * `POST /files/projects`: every note the reader may see whose front matter holds a project id, wherever it sits, each
 * with its front matter, for the app's Projects List (Dev, 2026-12-07, part 4 of SUPA-182: "the id is what makes a
 * project"). The List draws its own folder's projects from the folder's notes (`folderNotesRoute.js`); this adds the
 * ones kept anywhere else, so a project note in an area or a resource folder is on the List too.
 *
 * The answer is the folder notes route's shape (`{kind: "projectNotes", notes: [{path, updatedAt?, props}]}`), so the
 * app reads each note as it reads a folder's. What this route does not serve answers 409 `not_object`, and the List
 * then draws its own folder alone: a workspace whose notes are not in its object yet, one behind on a change, a reader
 * the object cannot judge.
 *
 * Only the workspace's own ids are listed (its label, `workspaceStore/projectIdFacts.js`): `id: ENG-42` copied from
 * somebody else's tracker makes no project here.
 *
 * A workspace whose projects were never numbered would see an empty List, since only an id makes a project (Bug
 * Basher's review of context#474). So the owner's full-access connection runs one pass of the backfill
 * (`fillProjectIdsPage`, the `manage` action `project_ids`), at most once per workspace per `FILL_EVERY_MS` in this
 * isolate. The List waits for it only until a pass has once found every project numbered; after that it runs behind the
 * answer, and at most once per `NUMBERED_MS`, since the look at every project held each open for one to five seconds
 * (Dev2, 2026-12-26: "project page loads fast from the table now?"). The pass numbers the projects-folder notes with none, writing one `id:` line in each, as the owner's `project_ids`
 * would. Anyone else (a member, an editor, a team-tier connection) never writes; their List fills once the owner has
 * opened it, or run `project_ids`.
 *
 * The object answers from its project index or by reading every note row, by `CONTEXT_PROJECT_INDEX`, read on every
 * request (`workspaceStore/projectIndex.js` `projectIndexMode`; SUPA-310's rollback switch, on by default as shadow).
 *
 * Served from the index, a project also carries its lifecycle where the index can tell it for certain
 * (`workspaceStore/projectSheets.js`): `{path, own, etag, text}`, the sheet that governs it, as the List draws it, at the
 * version the sheet row holds now. A project without one is read by the app as before. In shadow, the object hands over
 * a few lifecycles it would have served (`lifecycleCheck`); each is read here from the sheet as stored and compared,
 * and the result counted in the object (`projectIndexParity`). A sheet saved since is not compared.
 *
 * Who may see each note is judged twice, as the folder notes route judges it: by the object, which names only what the
 * reader may see (`workspaceStore/projectIdFacts.js`), and here again with `canSee` over the rules the session reads.
 */

import { canSee, isPlumbing } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { fillProjectIdsPage } from "../projects/projectIds.js";
import { projectIdPrefix } from "../projects/projectPaths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { projectIndexMode } from "../workspaceStore/projectIndex.js";
import { drawnSheet } from "../workspaceStore/projectSheets.js";
import { isEncryptedNote } from "../encryption/format.js";
import { inBatches, propsAsking } from "./folderNotesRoute.js";
import { onceMore } from "./mailNotesRoute.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

export const PROJECT_LIST_PATH = "/files/projects";

/** Projects one answer carries at most. */
export const PROJECT_LIST_NOTES = 2_000;

const notServed = () => json({ error: "not_object" }, 409);

/** How long a List's backfill pass runs before it answers; the rest is numbered on a later open. */
export const FILL_BUDGET_MS = 6_000;
/** How often one isolate runs the pass for one workspace. */
export const FILL_EVERY_MS = 10 * 60_000;
/** How long a look that found every project numbered is believed: a save numbers its own project, so little is missed. */
export const NUMBERED_MS = 60 * 60_000;
const filledAt = new Map();

/** One backfill pass, for a reader who may write, at most every `FILL_EVERY_MS`. How many it numbered; never fails the List. */
async function numberUnnumbered(store, session, now) {
  const workspace = store?.actor?.workspaceId;
  // The owner's full-access connection only, as `manage` `project_ids` is (`tools/projectIds.js`): it writes across the
  // whole context, so a member or a team-tier connection lists the ids that exist and writes nothing.
  if (session?.scope !== "private" || !hasScope(session, SCOPE_WRITE) || typeof workspace !== "string") return 0;
  const at = filledAt.get(workspace);
  if (at !== undefined && now - at < FILL_EVERY_MS) return 0;
  filledAt.set(workspace, now);
  try {
    const page = await fillProjectIdsPage(store, { budgetMs: FILL_BUDGET_MS });
    // Out of time with some left: the next open goes on. A skipped note (sealed, being saved) waits for the next pass.
    if (page.served && page.left > 0) filledAt.delete(workspace);
    return page.numbered;
  } catch {
    filledAt.delete(workspace);
    return 0;
  }
}

/** The pass behind the answer: nobody waits for it. */
function numberBehind(store, session, now) {
  const work = numberUnnumbered(store, session, now);
  try {
    store.defer?.(work);
  } catch {
    // A host that refuses waitUntil still runs the work, unawaited.
  }
}

/** For tests: forget which workspaces had a pass. */
export const forgetProjectListFills = () => filledAt.clear();

/**
 * One line per List open the index took part in: which way answered and the index's health, with its running parity
 * counts, so the rollout bar (zero differences over at least 100 staff loads, SUPA-310) can be read from the logs.
 * Counts and the workspace's id only, never a path.
 */
export function indexSaid(store, index, log = console.log) {
  if (index === null || typeof index !== "object") return;
  const count = (value) => (Number.isFinite(value) ? value : null);
  const pair = (value) => ({ same: count(value?.same), differ: count(value?.differ) });
  try {
    log(
      JSON.stringify({
        event: "project_index_list",
        ...(typeof store?.actor?.workspaceId === "string" ? { workspace: store.actor.workspaceId } : {}),
        answered: typeof index.answered === "string" ? index.answered : null,
        ready: index.ready === true,
        dirty: count(index.dirty),
        uncertain: count(index.uncertain),
        parity: pair(index.parity),
        lifecycleParity: pair(index.lifecycleParity),
        ...(index.lifecycles ? { lifecycles: { told: count(index.lifecycles.told), untold: count(index.lifecycles.untold) } } : {}),
      }),
    );
  } catch {
    // Saying it never fails the List.
  }
}

/**
 * The shadow lifecycle check: each sheet read as stored and compared, as the List draws it, with what the index would have served.
 * Counted in the object; never fails or changes the List.
 */
async function checkLifecycles(store, client, judged, checks) {
  if (checks.length === 0 || typeof store?.get !== "function") return;
  try {
    const results = await Promise.all(
      checks.map(async ({ path, etag, text: kept, sealed }) => {
        const found = await store.get(path).catch(() => null);
        if (found === null || typeof found?.text !== "function" || found.etag !== etag) return null;
        const text = await found.text().catch(() => null);
        if (typeof text !== "string") return null;
        if (isEncryptedNote(text) || sealed === true) return { path, same: isEncryptedNote(text) && sealed === true };
        return { path, same: drawnSheet(text) === kept };
      }),
    );
    const compared = results.filter((result) => result !== null);
    if (compared.length === 0) return;
    const differ = compared.filter((result) => !result.same).map((result) => result.path);
    await client.facts({ ask: "projectIndexParity", same: differ.length === 0, paths: differ, ...judged });
  } catch {
    // A check never fails the List.
  }
}

/** Serves the List's projects for `session` on `store`, the request's own store (`objectReading` names its object). */
export async function handleProjectList(request, store, session, now = Date.now(), indexSwitch = undefined) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);

  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client.facts !== "function") return notServed();
  const { client, judged, settledBehind } = reader;

  const label = projectIdPrefix(store?.actor?.workspaceSlug ?? session?.workspaceSlug);
  const list = () => onceMore(() => client.facts({ ask: "projectList", label, index: projectIndexMode(indexSwitch), ...judged })).catch(() => null);
  const [privacy, first] = await Promise.all([loadPrivacyState(store), list()]);
  let listed = first;
  if (listed?.served === true) {
    if (!Number.isFinite(listed.numbered)) {
      if ((await numberUnnumbered(store, session, now)) > 0) listed = await list();
    } else if (now - listed.numbered >= NUMBERED_MS) numberBehind(store, session, now);
  }
  if (privacy.error || listed === null) return json({ error: "unavailable" }, 503);
  if (settledBehind(listed) || listed.served !== true || !Array.isArray(listed.projects)) return notServed();
  const { rules, overrides } = privacy;
  indexSaid(store, listed.index);

  const visible = (path) => typeof path === "string" && !isPlumbing(path) && canSee(path, session.scope, rules, overrides, session.grantedGroups);
  const checked = checkLifecycles(store, client, judged, Array.isArray(listed.lifecycleCheck) ? listed.lifecycleCheck.filter((each) => visible(each?.path)) : []);
  const lifecycles = new Map(listed.projects.filter((project) => project?.lifecycle && visible(project.lifecycle.path)).map((project) => [project.path, project.lifecycle]));
  const updated = new Map(listed.projects.filter((project) => Number.isFinite(project?.updatedAt)).map((project) => [project.path, project.updatedAt]));
  const paths = listed.projects
    .map((project) => project?.path)
    .filter((path) => typeof path === "string" && isNotePath(path) && !isPlumbing(path) && canSee(path, session.scope, rules, overrides, session.grantedGroups))
    .slice(0, PROJECT_LIST_NOTES);

  // Together, never one after another: each ask is a trip to the object.
  const { perAsk, inFlight } = propsAsking(store);
  const asks = [];
  for (let at = 0; at < paths.length; at += perAsk) asks.push(paths.slice(at, at + perAsk));
  let answers;
  try {
    answers = await inBatches(asks, inFlight, (batch) => client.facts({ ask: "props", paths: batch, ...judged }));
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  const notes = [];
  for (const answer of answers) {
    if (settledBehind(answer) || answer?.served !== true || !Array.isArray(answer.props)) return notServed();
    for (const row of answer.props) {
      // Sealed: its front matter is sealed too (no props), so it is left out, as a folder's sealed note is.
      if (!row || typeof row.path !== "string" || row.sealed === true || typeof row.props !== "string") continue;
      notes.push({ path: row.path, ...(row.noteId ? { noteId: row.noteId } : {}), ...(updated.has(row.path) ? { updatedAt: updated.get(row.path) } : {}), props: row.props, ...(lifecycles.has(row.path) ? { lifecycle: lifecycles.get(row.path) } : {}) });
    }
  }
  await checked;
  return json({ kind: "projectNotes", notes });
}
