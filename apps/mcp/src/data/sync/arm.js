/**
 * The shared steps of arming and reading a "Fetch from a URL" source, used by both the app's route (`route.js`, the
 * console only) and the agent tool `data_sync` (`tools/dataSync.js`, for an owner or editor acting for themselves).
 * One implementation, so the two can never disagree about who may arm, what the source must say, or how a refusal reads.
 *
 * - `readSources`: the Data folder's source rows the reader can read, with the one note's text when asked.
 * - `mayArm`: the arming check, with write and an owner or editor role. Anyone else gets `ARM_REFUSED`.
 * - `armUrlSource`: the url tail of arming: the about.md must say `source: url` with a public https address, then the
 *   sync object is asked to arm it. Returns `{status, body}` as a plain object; the caller wraps it in its own answer.
 * - `sourcesStatus`: the sync object's status for the rows the reader can read, as the app's route has always answered.
 *
 * Nothing here decides who the caller is. The session is the one the caller's route already resolved.
 */

import { hasScope, SCOPE_WRITE } from "../../session.js";
import { publicHttps } from "../fetch/url.js";
import { urlSourceOf } from "./about.js";
import { callDataSync } from "./object.js";
import { sourceFolderOf } from "./run.js";
import { keptSheetOf } from "./snap.js";

/** What a caller who may not arm a source is told, in the app's route and in the tool alike. */
export const ARM_REFUSED = "Only a workspace's owners and editors can sync a source.";

/** Arming is an owner's or editor's step, with write (`editor` and `owner` are the roles that write a source's sheets). */
export function mayArm(session) {
  return hasScope(session, SCOPE_WRITE) && (session.role === "owner" || session.role === "editor");
}

/**
 * The reader's Data folder and the found rows (with the one note's text when `withBody`), as the object judges them:
 * `about.md`s in source folders, or metric notes directly in `metrics/`.
 */
export async function readSources(reader, paths, { withBody = false, kind = "url" } = {}) {
  const { client, judged, settledBehind } = reader;
  const [looked, jobs] = await Promise.all([
    client.rows.lookup({ paths, ...judged, ...(withBody && paths.length === 1 ? { withBody: true } : {}) }),
    client.facts({ ask: "jobs", ...judged }),
  ]);
  if (settledBehind(looked) || settledBehind(jobs)) return null;
  const dataFolder = jobs?.served === true ? (jobs.jobs?.data ?? null) : null;
  const placed = kind === "metric" ? (path) => keptSheetOf(path, dataFolder) !== null : (path) => sourceFolderOf(path, dataFolder) !== null;
  const rows = (looked?.rows ?? []).filter((row) => row?.found === true && row.kind === "file" && placed(row.path) && typeof row.noteId === "string");
  return { rows, dataFolder };
}

/** The `{status, body}` a failed arm of the sync object answers with: the object's own words, and 409 only when it is full. */
function armFailure(answered) {
  const said = typeof answered.body?.said === "string" ? answered.body.said : null;
  return {
    status: answered.body?.error === "too_many" ? 409 : 503,
    body: { error: answered.body?.error ?? "unavailable", ...(said ? { message: said } : {}) },
  };
}

/**
 * Arm one url source: its about.md (already read as `text`, in the row `row`) must say `source: url` with a public
 * https address. Then the sync object runs it at once and keeps it hourly. `{status, body}`, never a Response.
 */
export async function armUrlSource(stub, session, row, text) {
  const settings = urlSourceOf(text);
  if (!settings.ok) return { status: 400, body: { error: "not_a_url_source", message: `This source can't sync: ${settings.said}.` } };
  if (publicHttps(settings.url) === null) {
    return { status: 400, body: { error: "refused", message: "The address must be https on a public name, with no port, login or IP address." } };
  }
  const answered = await callDataSync(stub, "arm", { workspaceId: session.workspaceId, noteId: row.noteId, armedBy: session.actorUserId });
  if (answered.status !== 200 || answered.body?.error) return armFailure(answered);
  return { status: 200, body: { about: row.path, armed: answered.body.armed === true, last: answered.body.last ?? null } };
}

/** Arm the bots' server source (`runServer.js`): this workspace's own server, so any owner or editor. */
export async function armServerSource(stub, session, row) {
  const answered = await callDataSync(stub, "arm", { workspaceId: session.workspaceId, noteId: row.noteId, armedBy: session.actorUserId, kind: "server" });
  if (answered.status !== 200 || answered.body?.error) return armFailure(answered);
  return { status: 200, body: { about: row.path, armed: answered.body.armed === true, last: answered.body.last ?? null } };
}

/**
 * The status of the url sources `found` names (from `readSources`): one `{about, armed, last, synced, line}` per source
 * the sync object knows. A source the reader cannot read is not in `found`, so it is not in the answer either.
 */
export async function sourcesStatus(stub, session, found, kind) {
  if (found.rows.length === 0) return { status: 200, body: { sources: [] } };
  const answered = await callDataSync(stub, "status", { workspaceId: session.workspaceId, noteIds: found.rows.map((row) => row.noteId) });
  if (answered.status !== 200 || !Array.isArray(answered.body?.sources)) return { status: 503, body: { error: "unavailable" } };
  const pathOf = new Map(found.rows.map((row) => [row.noteId, row.path]));
  const named = kind === "metric" ? "metric" : "about";
  const sources = answered.body.sources.map((source) => ({
    [named]: pathOf.get(source.noteId),
    armed: source.armed === true,
    last: source.last ?? null,
    synced: source.synced ?? null,
    line: typeof source.line === "string" ? source.line : null,
  }));
  return { status: 200, body: { sources } };
}
