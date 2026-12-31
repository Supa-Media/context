/**
 * The gateway's side of position memory (SUPA-235; rules in `organization/positionMemory.js`). Every save through the
 * shared write path (app, MCP, runner) to a position's folder is checked against the org chart as it is now,
 * and signed with who wrote it for which position; a position's record aimed at a bot's own folder is refused with
 * where it belongs. A search aimed at a position's folder runs only for someone who acts for that position, and a
 * search aimed nowhere in particular leaves position records out, so a bot with two jobs sees one job's lessons only
 * when it searches as that job.
 *
 * Runs only where CONTEXT_ORG_CORE covers the workspace; elsewhere nothing here applies and saves go as before.
 * Refusals are one sentence that names no position, path or holder the caller did not give.
 */
import { boundBotsOf } from "../../mail/boundBot.js";
import { orgCoreOn } from "../../organization/orgCore.js";
import { memoryAccess, memoryFolderOfPrefix, memoryPathOf, memoryPrefixOf, isMemoryRecord, NOTE_PART, SIGNED_PARTS, signRecord, wrongPlace } from "../../organization/positionMemory.js";
import { readPublishedChart } from "../../organization/publishedChart.js";
import { replaceNoteText } from "./replaceInObject.js";
import { announceCommittedToPresence } from "../../live/presence.js";
import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";

export const MEMORY_ACCESS_REFUSAL =
  "permission denied: this connection does not act for that position in the org chart, so its records are not " +
  "open to it. Save a lesson only in organization/positions/<position>/ for a position the chart gives you (manage " +
  "project_authority, action chart, lists yours), or ask an owner. No private-path information is disclosed by this error.";
export const WRONG_PLACE_REFUSAL =
  "nothing was written: a position's record belongs with the position, not in a bot's folder, so the next holder " +
  "finds it. Save it as organization/positions/<position>/lessons/<name>.md (or playbooks/, handovers/, MEMORY.md) instead.";

const on = (store) => orgCoreOn(store?.env, store?.actor?.workspaceSlug);

/** The org chart's positions and links, `{seats: null}` when the workspace has no positions or it cannot be read. */
async function publishedChart(store) {
  const { seats, links } = await readPublishedChart(store);
  return { seats, links };
}

async function callerOf(store) {
  const bots = (await boundBotsOf(store).catch(() => [])).map((each) => each.bot);
  const actor = store?.actor ?? {};
  return { bots, userId: typeof actor.userId === "string" ? actor.userId : null, owner: actor.role === "owner" };
}

/** `under:` in a note's front matter: the power an assistant says it writes under. */
function underOf(content) {
  const head = typeof content === "string" ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "" : "";
  return /^under:[ \t]*["']?([a-z]+)["']?[ \t]*$/m.exec(head)?.[1] ?? null;
}

/** Whether a record is Markdown, the only kind with front matter to sign: a sheet (`.csv`) is checked, never signed. */
const signable = (path) => isNotePath(path);

/**
 * For a save of `content` to `path`: null when position memory has nothing to say, `{refusal}` to answer with, or
 * `{content}` signed for the position.
 */
export async function positionMemorySave(store, path, content, options = {}) {
  const decided = await positionMemoryEdit(store, path, content, options);
  if (!decided || decided.refusal) return decided;
  return { content: decided.sign(content) };
}

/**
 * What position memory says about a save of `content` to `path`: null when nothing, `{refusal}` to answer with, or
 * `{sign}`, which signs a text of this record for this writer (unchanged where nothing is signed). Every door that
 * saves runs it: `write` and its `rows` (through `toolWriteNote`), and the app's whole-note save and live editor
 * (`live/noteWriteRoute.js`, `live/collaborationRoute.js`).
 */
export async function positionMemoryEdit(store, path, content, { now = Date.now() } = {}) {
  if (!on(store)) return null;
  if (wrongPlace(path, content)) return { refusal: WRONG_PLACE_REFUSAL };
  const found = memoryPathOf(path);
  // The position's own note is written like any note (`organization/positionPaths.js`).
  if (!found || found.part === NOTE_PART) return null;
  const [chart, caller] = await Promise.all([publishedChart(store), callerOf(store)]);
  const access = memoryAccess({ ...chart, ...caller, folder: found.folder, mode: "write", part: found.part, under: underOf(content), now });
  if (!access.ok) return { refusal: access.error === "wrong-place" ? WRONG_PLACE_REFUSAL : MEMORY_ACCESS_REFUSAL };
  // One folder per position: the slug folder that holds its about.md, so its knowledge sits with its charter. A save
  // aimed at its pos-N or an old alias is pointed there. Told only to a caller who acts for it, so it discloses nothing.
  if (access.folder !== found.folder)
    return { refusal: `nothing was written: this position's records live under ${memoryPrefixOf(access.folder)}/. Save it there instead.` };
  const signed = SIGNED_PARTS.has(found.part) && signable(path);
  return { sign: (text) => (signed ? signRecord(text, access) : text) };
}

/**
 * For a search under `prefix`: `{refusal}` when it is aimed at a position this caller does not act for, else
 * `{prefix, keep}`, the prefix to search (an alias becomes the permanent ID's folder) and the filter for its hits.
 */
export async function positionMemorySearch(store, prefix, { now = Date.now() } = {}) {
  const pass = { prefix, keep: () => true };
  if (!on(store)) return pass;
  const folder = memoryFolderOfPrefix(prefix);
  // Aimed nowhere in particular: position records stay out, whoever asks.
  if (folder === null) return { prefix, keep: (path) => !isMemoryRecord(path) };
  const [chart, caller] = await Promise.all([publishedChart(store), callerOf(store)]);
  const access = memoryAccess({ ...chart, ...caller, folder, mode: "read", now });
  if (!access.ok) return { refusal: MEMORY_ACCESS_REFUSAL };
  const rest = prefix.replace(/\/+$/, "").slice(memoryPrefixOf(folder).length);
  return { prefix: memoryPrefixOf(access.folder) + rest, keep: () => true };
}

/**
 * For a move or an archive touching `paths` (sources and destinations): `{refusal}` when any of them is a position's
 * record this caller may not write, else null. Moving a record out takes it from the next holder, so the source is
 * checked as a write too; a whole position folder moves only for an owner.
 */
export async function positionMemoryMove(store, paths, { now = Date.now() } = {}) {
  if (!on(store)) return null;
  const touched = (Array.isArray(paths) ? paths : [])
    .filter((path) => typeof path === "string")
    .map((path) => {
      const whole = /^organization\/positions\/([a-z0-9][a-z0-9-]{0,62})\/*$/.exec(path);
      if (whole) return { folder: whole[1], part: "AGENTS.md" };
      // A folder moved whole (`.../lessons`) is read as what it holds.
      const found = memoryPathOf(path);
      return found?.part === "other" ? memoryPathOf(`${path.replace(/\/+$/, "")}/_`) : found;
    })
    // The position's note moves like any note (a flat `x.md` into `x/about.md` included); its folder moved whole
    // still takes an owner, above.
    .filter((found) => found && found.part !== "other" && found.part !== NOTE_PART);
  if (!touched.length) return null;
  const [chart, caller] = await Promise.all([publishedChart(store), callerOf(store)]);
  for (const found of touched) {
    const access = memoryAccess({ ...chart, ...caller, folder: found.folder, mode: "write", part: found.part, now });
    if (!access.ok) return { refusal: MEMORY_ACCESS_REFUSAL };
  }
  return null;
}

/** The app's refusal code for a position's record this person or bot may not write (`live/` routes answer 403 with it). */
export const POSITION_READ_ONLY = "POSITION_READ_ONLY";

/**
 * After a live edit of a position's record (`live/collaborationRoute.js`): the editor sends Yjs updates, not text, so
 * the signature cannot ride in the update. When `committed.text` is not yet signed for this writer, it is signed as
 * one more replacement on top of that exact version (`onlyCurrent`), the way dates are stamped (`notes/dateStamp.js`),
 * and the editor gets it from presence. Returns the signed version, or null when nothing changed or a later edit won
 * the race (that edit signs on its own commit).
 */
export async function signLiveEdit(store, path, committed, sign) {
  if (typeof sign !== "function" || typeof committed?.text !== "string" || typeof committed.etag !== "string") return null;
  const text = sign(committed.text);
  if (text === committed.text) return null;
  try {
    const result = await replaceNoteText(store, path, { expectedEtag: committed.etag, onlyCurrent: true, text });
    await announceCommittedToPresence(store, path, result);
    return result;
  } catch {
    return null;
  }
}
