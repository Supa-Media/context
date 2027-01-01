/**
 * The id layer's questions (`idLayout.js`) answered by the workspace's object alone, for a caller who is not the one
 * judging who may see a note: the gateway's second ask where a reader's own view does not settle a path
 * (`objectLookup.js`), a mail capture (`infra/email-worker/src/index.ts`) and the app's own file operations
 * (`apps/convex/functions/lib/noteIds/consoleLayer.ts`). Convex's copy of the tree stopped on 2026-12-26 and is never
 * asked.
 *
 * - A row is answered whoever may see it, as a write must find it; the rules the store holds judge it afterwards.
 * - A built-in folder's default name (`inbox/...`) reaches the folder doing that job now, unless a root folder has the
 *   name itself (`packages/shared/src/folderRoles.cjs` `jobPath`). The row is answered under the name asked, and its
 *   write is recorded where it was found.
 * - An object that fails, is behind, or answers short refuses (`busy`): nothing missing from it reads as "no note".
 *
 * `object` is the questions as the caller reaches them:
 * @typedef {{
 *   indexKeys: (fields: {paths: string[]}) => Promise<unknown>,
 *   lookup?: (fields: {paths: string[], scope: string, audience: string, groups: string[], workspaceKind?: string|null}) => Promise<unknown>,
 *   jobs: () => Promise<unknown>,
 *   wrote: (record: Record<string, unknown>) => Promise<unknown>,
 *   adopt: (note: Record<string, unknown>) => Promise<unknown>,
 * }} ObjectQuestions
 */

import folderRoles from "../../../../packages/shared/src/folderRoles.cjs";
import { narrowNote } from "../controlPlane/noteIds.js";

const { jobOfName, jobPath } = folderRoles;
const CHAT_HOMES = "tex/groups/";

/** Refusals of an adoption that are about this note, for good: the name or the id is somebody else's. */
const HELD = new Set(["taken", "note_id_held"]);

/** What `busy` is told when nobody knows whether an adoption landed: its error carries `mayHaveLanded`. */
export const UNCONFIRMED = "adoption not confirmed";

/**
 * @param {ObjectQuestions} object
 * @param {{
 *   busy?: (why: string) => Error,
 *   kind?: () => Promise<"personal"|"shared"|null>,
 *   keepsChatHomes?: () => Promise<boolean>,
 *   placesTexNotes?: boolean,
 *   defaults?: Record<string, unknown>,
 *   landing?: boolean,
 *   acceptsBehind?: boolean,
 *   refused?: (reason: string|null) => void,
 * }} [options]
 *   `kind`: the workspace's, which decides whether a new note has a Tex home.
 *   `keepsChatHomes`: whether this is the workspace that keeps group chats' homes, asked only when the object could not
 *   place a note there and doesn't say (`sealsChats`). `placesTexNotes: false`: a writer whose new notes are never kept in Tex's store (mail).
 *   `defaults`: what every adoption says besides the note, its tier included; the note's own tier wins.
 *   `acceptsBehind`: a writer who is nobody's view (mail): an access change still on its way moves no note, so it doesn't
 *   hold the save. Everybody else is refused until it has landed.
 *   `landing`: notes brought from another workspace, which never save over what is here.
 */
export function objectIdHooks(object, { busy = (why) => new Error(why), kind = async () => null, keepsChatHomes = async () => true, placesTexNotes = true, defaults = { tier: "team" }, landing = false, acceptsBehind = false, refused = () => {} } = {}) {
  /** The object's answer as one row for each path asked, or a refusal. */
  const rowsFor = (paths, answer) => {
    const rows = answer?.rows;
    if ((answer?.behind === true && !acceptsBehind) || answer?.served === false || !Array.isArray(rows) || rows.length !== paths.length) throw busy("rows not served");
    paths.forEach((path, at) => {
      if (rows[at]?.path !== path || typeof rows[at].found !== "boolean") throw busy("rows malformed");
    });
    return rows;
  };
  const entryOf = (row) => {
    if (row.kind === "folder") return { state: "folder" };
    const entry = narrowNote({ state: "keyed", key: row.key, noteId: row.noteId, etag: row.etag, size: row.size });
    if (entry === null) throw busy("row malformed");
    return entry;
  };

  // Which folder does each built-in job, asked only where nothing is at a path under one's name, and once for the store.
  let jobs;
  const carry = async (path) => {
    const slash = path.indexOf("/");
    if (jobOfName(slash < 0 ? path : path.slice(0, slash)) === null) return path;
    jobs ??= object.jobs().then((answer) => {
      if (answer?.served !== true || !answer.jobs || typeof answer.jobs !== "object" || !Array.isArray(answer.roots)) throw busy("jobs not served");
      return answer;
    });
    try {
      return jobPath(await jobs, path);
    } catch (error) {
      jobs = undefined;
      throw error;
    }
  };

  /** Where the last lookup of a path found its place, which its write is then recorded at. */
  const placed = new Map();

  /** The rows at `wanted`, unjudged, put in `notes` under the names asked. Answers the ones with nothing there. */
  const rowsInto = async (notes, wanted) => {
    if (wanted.length === 0) return [];
    const paths = wanted.map(({ path }) => path);
    const rows = rowsFor(paths, await object.indexKeys({ paths }));
    return wanted.filter(({ asked, path }, at) => {
      placed.set(asked, path);
      if (rows[at].found) notes[asked] = entryOf(rows[at]);
      return !rows[at].found;
    });
  };
  /** The same paths where their folder's job is done now, without those that stay where they are. */
  const elsewhere = async (wanted) =>
    (await Promise.all(wanted.map(async ({ asked, path }) => ({ asked, path: await carry(path) })))).filter(({ path }, at) => path !== wanted[at].path);
  const asAsked = (paths) => paths.map((path) => ({ asked: path, path }));

  // Whether the object says it keeps group chats' homes; `null` until it does.
  let sealsChats = /** @type {boolean | null} */ (null);

  /** Where a new note at each of `wanted` is kept, in `texHomes`; answers the ones the object doesn't settle. */
  const placesInto = async (texHomes, wanted) => {
    if (wanted.length === 0) return [];
    const at = wanted.map(({ path }) => path);
    const workspaceKind = await kind();
    const answer = await object.lookup({ paths: at, scope: "private", audience: "member", groups: [], ...(workspaceKind === null ? {} : { workspaceKind }) });
    const rows = rowsFor(at, answer);
    if (typeof answer.sealsChats === "boolean") sealsChats = answer.sealsChats;
    return wanted.filter(({ asked }, index) => {
      const row = rows[index];
      // Made since it was looked for.
      if (row.found) throw busy("made meanwhile");
      if (typeof row.texHome === "string") texHomes[asked] = row.texHome;
      return row.absent !== true;
    });
  };

  const lookup = async (paths) => {
    const notes = /** @type {Record<string, unknown>} */ ({});
    const texHomes = /** @type {Record<string, string>} */ ({});
    // Every workspace's notes are kept by id; the capability probe never names a note.
    if (paths.length === 0 || (paths.length === 1 && paths[0] === ".context/keyed-probe")) return { keyed: true, notes, texHomes };
    const missing = await rowsInto(notes, asAsked(paths));
    if (!placesTexNotes) {
      await rowsInto(notes, await elsewhere(missing));
      return { keyed: true, notes, texHomes };
    }
    const unsettled = await placesInto(texHomes, missing);
    const moved = await elsewhere(unsettled);
    const carried = new Set(moved.map(({ asked }) => asked));
    const left = [...unsettled.filter(({ asked }) => !carried.has(asked)), ...(await placesInto(texHomes, await rowsInto(notes, moved)))];
    // A chat's home the object can't name: nothing is placed on a guess. Only one workspace keeps chats' homes, so the
    // same path anywhere else, and anything else left, is an ordinary new note.
    if (left.some(({ path }) => path.startsWith(CHAT_HOMES)) && (sealsChats ?? (await keepsChatHomes()))) throw busy("chat home unplaced");
    // Personal or shared not known: the path may be in a Tex folder, whose notes are kept elsewhere.
    if (left.length > 0 && (await kind()) === null) throw busy("workspace kind unknown");
    return { keyed: true, notes, texHomes };
  };

  const lookupRead = async (paths) => {
    const notes = /** @type {Record<string, unknown>} */ ({});
    if (paths.length > 0) await rowsInto(notes, await elsewhere(await rowsInto(notes, asAsked(paths))));
    return { keyed: true, notes, texHomes: /** @type {Record<string, string>} */ ({}) };
  };

  /** @param {{path: string, key: string, etag: string, size?: number, at?: number}} record */
  const wrote = async ({ path, key, etag, size, at }) => {
    const ask = async (where) => (await object.wrote({ path: where, key, etag, keyed: true, at: at ?? Date.now(), ...(size === undefined ? {} : { size }) }))?.ok === true;
    const first = placed.get(path) ?? path;
    if (await ask(first)) return { recorded: true };
    // Looked up by somebody else's hooks (`objectLookup.js`), so its place was not learned here.
    const now = placed.has(path) ? first : await carry(path);
    return { recorded: now !== first && (await ask(now)) };
  };

  const adopt = async (note) => {
    const workspaceKind = await kind();
    let path = placed.get(note.path) ?? note.path;
    const ask = async (fields) => {
      const body = { ...defaults, ...note, path, tier: note.tier ?? defaults.tier, ...(workspaceKind === null ? {} : { workspaceKind }), ...(landing ? { noTwin: true } : {}), ...fields };
      // Asked again when no answer came: the object answers the same adoption twice the same way.
      try {
        return await object.adopt(body);
      } catch {
        try {
          return await object.adopt(body);
        } catch (error) {
          throw Object.assign(busy(UNCONFIRMED), { mayHaveLanded: true, cause: error });
        }
      }
    };
    let answer = await ask({});
    if (answer?.reason === "job_folder") {
      const home = await carry(path);
      // No folder does this name's job: an ordinary new folder.
      const stands = home === path ? { firstLayout: true } : {};
      path = home;
      answer = await ask(stands);
    }
    if (answer?.adopted === true) return { adopted: true, taken: null };
    const reason = typeof answer?.reason === "string" ? answer.reason : null;
    if (!HELD.has(reason)) {
      refused(reason);
      throw busy("adoption refused");
    }
    const notes = /** @type {Record<string, unknown>} */ ({});
    if (!landing && reason === "taken") await rowsInto(notes, [{ asked: note.path, path }]);
    return { adopted: false, taken: notes[note.path] ?? null };
  };

  /** The notes in one answer about `paths`, as somebody else asked it (a person's own view). */
  const entriesIn = (paths, answer) => {
    const rows = rowsFor(paths, answer);
    return Object.fromEntries(paths.flatMap((path, at) => (rows[at].found ? [[path, entryOf(rows[at])]] : [])));
  };

  return {
    lookup,
    lookupRead,
    entriesIn,
    wrote,
    adopt,
    // Notes are erased by the object itself (`ws.write.erase`), never one at a time through the id layer.
    removed: async () => {
      throw new Error("removing a note's row is not supported here");
    },
  };
}
