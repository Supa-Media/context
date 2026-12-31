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
 * Only the workspace's own ids are listed (its label, `packages/projects/object/projectIdFacts.js`): `id: ENG-42` copied from
 * somebody else's tracker makes no project here.
 *
 * Opening the list never numbers notes. The owner explicitly runs manage.project_ids
 * to migrate notes that predate stable IDs.
 *
 * The object answers from its project index or by reading every note row, by `CONTEXT_PROJECT_INDEX`, read on every
 * request and read there (`packages/projects/object/projectIndex.js` `projectIndexMode`; SUPA-310's rollback switch, on by default as shadow).
 *
 * Served from the index, a project also carries its lifecycle where the index can tell it for certain
 * (`packages/projects/object/projectSheets.js`): `{path, own, etag, text}`, the sheet that governs it, as the List draws it, at the
 * version the sheet row holds now. A project without one is read by the app as before. In shadow, the object hands over
 * a few lifecycles it would have served (`lifecycleCheck`); each is read here from the sheet as stored and compared,
 * and the result counted in the object (`projectIndexParity`). A sheet saved since is not compared.
 *
 * Who may see each note is judged twice, as the folder notes route judges it: by the object, which names only what the
 * reader may see (`packages/projects/object/projectIdFacts.js`), and here again with `canSee` over the rules the session reads.
 */

import { canSee, isPlumbing } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { INDEX_BYTES, INDEX_ROWS } from "../../../../packages/sdk/workspaceIndex.js";
import { workspaceIdPrefix } from "../lists/projectId.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { checkLifecycles, indexSaid } from "./indexHealth.js";
export { indexSaid };
import { propsAsking } from "./folderNotesRoute.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

export const PROJECT_LIST_PATH = "/files/projects";

/** Projects one answer carries at most. */
export const PROJECT_LIST_NOTES = INDEX_ROWS;
const sizeOf = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
const notServed = () => json({ error: "not_object" }, 409);
const oversized = () => json({ error: "project_list_too_large" }, 413);
function refusal(error) {
  if (error === "project_list_too_large") return oversized();
  if (error === "query_budget_exceeded") return json({ error }, 429, { "Retry-After": "60" });
  return json({ error }, 503);
}

/** Serves the List's projects for `session` on `store`, the request's own store (`objectReading` names its object). */
export async function handleProjectList(request, store, session, now = Date.now(), indexSwitch = undefined) {
  const envelope = notes => ({ kind: "projectNotes", notes });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);

  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client.facts !== "function") return notServed();
  const { client, judged, settledBehind } = reader;
  const label = workspaceIdPrefix(store?.actor?.workspaceSlug ?? session?.workspaceSlug);
  // No implicit retries or background backfill: a retry is a new, metered request.
  const deadline = Date.now() + 20_000;
  const [privacy, listed] = await Promise.all([loadPrivacyState(store),
    client.facts({ ask: "projectList", surface: "app", label, index: indexSwitch, ...judged }).catch(() => null)]);
  if (privacy.error || !listed) return refusal("unavailable");
  if (listed.error) return refusal(listed.error);
  if (settledBehind(listed) || listed.served !== true || !Array.isArray(listed.projects)) return notServed();
  if (listed.projects.length > PROJECT_LIST_NOTES) return oversized();
  const { rules, overrides } = privacy;
  indexSaid(store, listed.index);
  const visible = path => typeof path === "string" && !isPlumbing(path) &&
    canSee(path, session.scope, rules, overrides, session.grantedGroups);
  const allowed = new Map();
  let metadata = 0;
  for (const project of listed.projects) {
    if (!visible(project?.path) || !isNotePath(project.path)) continue;
    if (project.lifecycle?.text?.length > INDEX_BYTES || (metadata += sizeOf(project)) > INDEX_BYTES) return oversized();
    allowed.set(project.path, project);
  }
  const paths = [...allowed.keys()];
  const { perAsk, inFlight } = propsAsking(store);
  const notes = [];
  let size = sizeOf(envelope([]));
  try {
    for (let start = 0; start < paths.length; start += perAsk * inFlight) {
      if (Date.now() >= deadline) return refusal("query_budget_exceeded");
      const batch = [];
      const requested = [];
      for (let at = start; at < paths.length && batch.length < inFlight; at += perAsk) {
        const names = paths.slice(at, at + perAsk);
        requested.push(new Set(names));
        batch.push(client.facts({ ask: "props", surface: "app", projectList: true, paths: names, ...judged }));
      }
      for (const [i, answer] of (await Promise.all(batch)).entries()) {
        if (answer?.error) return refusal(answer.error);
        if (settledBehind(answer) || answer?.served !== true || !Array.isArray(answer.props)) return notServed();
        for (const row of answer.props) {
          const project = allowed.get(row?.path);
          if (!project || !requested[i].delete(row.path)) return refusal("incomplete_properties");
          allowed.delete(row.path);
          if (row.sealed === true) continue;
          if (typeof row.props !== "string") return notServed();
          if (row.props.length > INDEX_BYTES) return oversized();
          const note = { path: row.path, ...(row.noteId ? { noteId: row.noteId } : {}),
            ...(Number.isFinite(project.updatedAt) ? { updatedAt: project.updatedAt } : {}), props: row.props,
            ...(visible(project.lifecycle?.path) ? { lifecycle: project.lifecycle } : {}) };
          size += sizeOf(note) + (notes.length ? 1 : 0);
          if (size > INDEX_BYTES) return oversized();
          notes.push(note);
        }
        if (requested[i].size) return refusal("incomplete_properties");
      }
    }
  } catch {
    return refusal("unavailable");
  }
  if (allowed.size) return refusal("incomplete_properties");
  if (Array.isArray(listed.lifecycleCheck) && Date.now() < deadline) {
    await checkLifecycles(store, client, judged, listed.lifecycleCheck.slice(0, 2).filter(each => visible(each?.path)));
  }
  return json(envelope(notes));
}
