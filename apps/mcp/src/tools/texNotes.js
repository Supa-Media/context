/**
 * `tex_notes`: the reads of a person's notes that Tex's own code makes, and no tool answers in the same shape.
 *
 * Tex is becoming an MCP client of Context like any other (docs/decisions/texting-assistant/tex-service.md), so it
 * no longer reads the workspace's store itself. Two of its reads have no tool that hands back the same thing:
 *
 *   - `file_bytes`: a file in their notes, as its bytes, for a page's upload box or an email's attachment
 *     (`Supa-Media/tex:tex/gateway/agent/uploads.js`). `read_file` hands back words; this hands back what is stored.
 *     Tex reads the file with `read_file` first, as before, and only a file that read saw is asked for here.
 *   - `tree_jobs`: which folder does each built-in job (`tree/facts.js` `factJobs`), for a night's run in Tex's Worker
 *     (`Supa-Media/tex:tex/gateway/agent/nightlyHere.js`): the dream's memories under the Inbox, and the folders housekeeping
 *     never tidies (Tex's and the website's). In-process the night asked its store's facts for the same thing. It takes
 *     no argument, and answers only what the session's own store's facts answer for this connection.
 *   - `team_can_see`: whether a path is one the workspace's members read by its rules (`texConnection.js` `teamCanSee`),
 *     for a chat that reads only its home to refuse a move out of it before anything else answers
 *     (`Supa-Media/tex:tex/gateway/agent/groupGuests.js` `homeOnlyCallTool`), as the in-process turn asks the privacy engine.
 *     Only a path in this workspace, never plumbing; anything else is `team: false`.
 *   - `tree_changed` and `tree_entries`: the workspace's tree as listed objects, for a check-in to tell what changed
 *     (`Supa-Media/tex:tex/gateway/agent/lookTree.js`): the tree's change index, then the whole tree. `list_notes` hands
 *     back a page of names; a check-in needs every key with its time.
 *
 * What holds it:
 *
 *   - Only Tex's own code reaches this action (`callTexAction` in `session.js`, the Tex service's door), never a
 *     model's tool call: it is not in the registry, so `callToolForSession` answers it as an unknown tool.
 *   - It reads only the store the session opened; no argument names a workspace, a person or a store.
 *   - `file_bytes` takes only a path in this workspace (never `@name/...`), of a type `read_file` opens, never
 *     plumbing (`.context/`, a dot folder, a Tex state key), and only one `canSee` lets this session's tier see by
 *     the workspace's rules, the very check `read_file` makes. Anything else is `found: false`, the same answer as a
 *     file that is not there.
 *   - The tree is the control plane's listing for this grant (`tree/served.js`), unchanged: nothing walks storage.
 */

import { canSee, isPlumbing } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { normalizePath } from "../notes/paths.js";
import { servedListingStore } from "../tree/served.js";
import { MAX_FILE_BYTES, readableFileType } from "./readFile.js";
import { base64FromBytes } from "../notes/embeds.js";
import { factJobs } from "../tree/facts.js";
import { toolError } from "./results.js";
import { teamCanSee } from "./texConnection.js";

export const TEX_NOTES_TOOL = "tex_notes";

/** The longest a check-in's page of the tree may wait: past it, the control plane client's own wait holds. */
const MOST_TIMEOUT_MS = 60_000;

/** Tex reads `structuredContent`; the text says what came back without carrying a file or a tree a second time. */
const ok = (data, said = data) => ({ content: [{ type: "text", text: JSON.stringify(said) }], structuredContent: data });
const NOT_FOUND = Object.freeze({ found: false });

const timeoutOf = (value) => (Number.isFinite(value) && value > 0 && value <= MOST_TIMEOUT_MS ? value : undefined);

/** The workspace-relative path `file_bytes` may read, or null: a readable file, never plumbing, never another workspace's. */
export function fileBytesPath(raw) {
  if (typeof raw !== "string" || raw.startsWith("@")) return null;
  const path = normalizePath(raw);
  if (!path || path.startsWith("@") || isPlumbing(path) || readableFileType(path) === null) return null;
  return path;
}

async function fileBytes(store, session, args) {
  const path = fileBytesPath(args.path);
  if (path === null) return ok(NOT_FOUND);
  const privacy = await loadPrivacyState(store);
  if (privacy.error || !canSee(path, session?.scope, privacy.rules, privacy.overrides)) return ok(NOT_FOUND);
  const object = await getWithLegacyFallback(store, path);
  if (!object) return ok(NOT_FOUND);
  const bytes = new Uint8Array(await object.arrayBuffer());
  // Too big for a page is told by its size alone: those bytes are never sent back.
  return ok({ found: true, size: bytes.byteLength, data: bytes.byteLength > MAX_FILE_BYTES ? null : base64FromBytes(bytes) }, { found: true, size: bytes.byteLength });
}

/** Whether the workspace's members read `args.path` by its rules: `{ team }`, false for a path it may not name. */
async function teamSees(store, args) {
  if (typeof args.path !== "string" || args.path.startsWith("@")) return ok({ team: false });
  const path = normalizePath(args.path);
  if (!path || path.startsWith("@") || isPlumbing(path)) return ok({ team: false });
  return ok({ team: await teamCanSee(store, path) });
}

/** The tree's change index since `since`: its plain entries, or `entries: null` when it does not answer whole. */
async function treeChanged(store, args) {
  if (typeof store?.treeManifest !== "function" || !Number.isFinite(args.since)) return ok({ entries: null });
  try {
    const answer = await store.treeManifest({ changedSince: args.since }, { timeoutMs: timeoutOf(args.timeout_ms) });
    if (answer?.served !== true || !Array.isArray(answer.entries) || answer.cursor !== null) return ok({ entries: null });
    const entries = answer.entries.filter((entry) => typeof entry?.path === "string" && entry.path !== "");
    return ok({ entries }, { listed: entries.length });
  } catch {
    return ok({ entries: null });
  }
}

/** A listed object with its time as milliseconds, so it reads the same after JSON. */
function plainObject(object) {
  const { uploaded, ...rest } = object ?? {};
  return uploaded instanceof Date && !Number.isNaN(uploaded.getTime()) ? { ...rest, uploadedAt: uploaded.getTime() } : rest;
}

/** Every key the tree holds for this grant, as listed objects, from a fresh listing; or why not, as a log code. */
async function treeEntries(store, args) {
  try {
    const timeoutMs = timeoutOf(args.timeout_ms);
    const objects = await servedListingStore(store, timeoutMs === undefined ? {} : { timeoutMs }).treeEntries();
    return ok({ entries: objects.map(plainObject) }, { listed: objects.length });
  } catch (error) {
    return ok({ code: typeof error?.code === "string" ? error.code : "failed" });
  }
}

/** Which folder does each built-in job, as the session's own store's facts say: `{ jobs, roots }`, or `jobs: null`. */
async function treeJobs(store) {
  const found = await factJobs(store);
  return ok(found === null ? { jobs: null, roots: [] } : { jobs: found.jobs, roots: found.roots });
}

/** One `tex_notes` call: `{ do, ... }`, on the store `session` opened. */
export async function texNotes(args, store, session) {
  const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  switch (a.do) {
    case "file_bytes":
      return await fileBytes(store, session, a);
    case "tree_changed":
      return await treeChanged(store, a);
    case "tree_entries":
      return await treeEntries(store, a);
    case "tree_jobs":
      return await treeJobs(store);
    case "team_can_see":
      return await teamSees(store, a);
    default:
      return toolError("Pass a known do.");
  }
}
