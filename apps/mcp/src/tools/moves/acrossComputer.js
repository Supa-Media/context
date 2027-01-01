/**
 * `move_note` between two workspaces when a computer keeps one of them, or both (SUPA-544;
 * `docs/decisions/gateway-protocol/local-workspace-reach.md`, "Moving a note to or from the cloud").
 *
 * The control plane's engine (`acrossKeyed.js`) can't reach a computer, so the gateway carries the note, by that
 * engine's rules: only an owner who reads private notes takes one out, the copy is a new note, it is never open to more
 * people than the original was, pictures stay behind, and links elsewhere are not rewritten. The copy is made first,
 * and the original goes to its own trash only at the version that was copied. So a step that fails never loses a note:
 * it leaves the original, and says so if there is a copy too. The cloud keeps nothing of a note that leaves it for a
 * computer but what its trash holds, and no name from a computer but that of the note it was given.
 */
import { isDrawingPath } from "../../../../../packages/drawings/src/excalidraw.js";
import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";
import { contextNameFor } from "../../context/identity.js";
import { rowVersion } from "../../live/moveFollow.js";
import { normalizePath } from "../../notes/paths.js";
import { isPlumbing, withoutOwnFolder } from "../../privacy/engine.js";
import { loadPrivacyState } from "../../privacy/state.js";
import { NoteCapReached } from "../../store/noteCap.js";
import { bareEtag } from "../etagPlace.js";
import { computerEnd, MoveRefused } from "../localWorkspace.js";
import { toolReadNote } from "../notes/read.js";
import { toolWriteNote } from "../notes/write.js";
import { toolError, toolText } from "../results.js";
import { viewOnlyRefusal } from "./objectMove.js";

const refuse = (words, more) => { throw new MoveRefused(words, more); };
const said = (result) => result.content.map((part) => part.text ?? "").join("\n");

async function rulesOf(store) {
  const held = await loadPrivacyState(store);
  if (held.error) refuse("that workspace's access rules could not be read just now; try again in a moment");
  return held;
}

/** A workspace in the cloud as one end of the move. */
function cloudEnd({ session, store }) {
  async function read(path) {
    const { rules, overrides } = await rulesOf(store);
    return await toolReadNote(store, session.scope, rules, overrides, path);
  }
  return {
    name: contextNameFor(session),
    async read(path) {
      const result = await read(path);
      if (result.isError) refuse(said(result));
      const { opened } = result;
      if (opened?.path !== path) refuse(opened?.path ? `that note is at ${opened.path} now; move it from there` : "not found");
      if (opened.encrypted) refuse("it is encrypted, so it can't leave its workspace");
      const header = said(result).split("\n\n", 1)[0];
      const field = (name) => new RegExp(`^${name}: (.+)$`, "m").exec(header)?.[1];
      // A rule naming a group means nothing in another workspace, so such a note counts as private.
      return { path, text: opened.text, etag: field("etag"), tier: field("visibility") === "team" ? "team" : "private" };
    },
    // A name something once had still opens what moved away from it, and is free.
    taken: async (path) => (await read(path)).opened?.path === path,
    async create(path, text, tier) {
      const { rules, overrides } = await rulesOf(store);
      const args = { path, content: text, ...(tier === "private" ? { visibility: "private" } : {}) };
      const result = await toolWriteNote(store, session.scope, rules, overrides, args, { pageAsWritten: true });
      const words = said(result);
      const made = /^(?:written|saved): (.+) \(etag ([^)\s]+)\)/.exec(words);
      // Its own words tell how to save over what is there, and name that note's version.
      if (words.startsWith("conflict")) refuse(`conflict: a note is already at ${path}`);
      if (result.isError) refuse(words, { uncertain: made !== null });
      return { path: made[1], etag: made[2], tier: /^visibility: (.+?)(?: \(|$)/m.exec(words)?.[1] ?? "private" };
    },
    async trash({ path, etag }) {
      const viewOnly = viewOnlyRefusal(store, [{ from: path }]);
      if (viewOnly !== null) refuse(said(viewOnly));
      const answer = await store.objectReading.client.write.trash({
        path, expectedEtag: await rowVersion(store, path, etag), scope: session.scope,
        groups: [...withoutOwnFolder(session.grantedGroups ?? new Set())], userId: session.actorUserId ?? null,
      });
      // Pending only for the control plane's copy of the tree: the object has done it.
      if (answer?.ok === true || answer?.code === "MIRROR_PENDING") return;
      if (answer?.code === "CHANGED") refuse("the note changed while it was being moved");
      refuse(typeof answer?.said === "string" ? answer.said : "the workspace didn't put it in the trash");
    },
  };
}

const canTrash = ({ store }) => store?.objectReading?.home === "object" && Boolean(store.objectReading.client);

/** What a note brings with it that a move between workspaces does not carry. */
function leftBehind(text) {
  const left = [...(text.includes("![") ? ["its pictures and other files"] : []), ...(/^```form\b/m.test(text) ? ["the answers to its form"] : [])];
  return left.length === 0 ? "" : `\nnot moved with it: ${left.join(" and ")}, which stay in the workspace it left`;
}

/**
 * @param {{session: object, store: object|null, hosted?: object}} source each end as `session.js` opened it; `hosted` is a computer's
 * @param {{session: object, store: object|null, hosted?: object}} destination
 */
export async function moveNoteAcrossComputer(source, destination, args) {
  const from = normalizePath(args.source);
  const to = normalizePath(args.destination);
  if (![from, to].every((path) => path && isNotePath(path) && !isPlumbing(path))) return toolError("invalid path: source and destination must each be a note's full path, ending in .md");
  const [old, next] = [source, destination].map((end) => (end.hosted ? computerEnd(end.hosted) : cloudEnd(end)));
  if (source.session.role !== "owner" || source.session.scope !== "private") {
    return toolError(`permission denied: moving a note out of ${old.name} needs owner access there, with private notes. Nothing was moved.`);
  }
  if (!source.hosted && !canTrash(source)) return toolError(`unavailable: ${old.name} can't give up a note just now. Nothing was moved; try again in a moment.`);
  // A drawing opens as words about it, and its real content is kept elsewhere.
  if (isDrawingPath(from) || isDrawingPath(to)) return toolError("a drawing can't be moved to or from a computer yet. Nothing was moved.");

  let note;
  let copy;
  try {
    note = await old.read(from);
    if (args.expected_source_etag !== undefined && bareEtag(args.expected_source_etag) !== note.etag) {
      return toolError(`conflict: source changed since you read it (current etag ${note.etag}); re-read and retry`);
    }
    await next.accepts?.(to, note.tier);
    if (await next.taken(to)) return toolError(`conflict: destination already exists: ${next.name}/${to}. Nothing was moved.`);
    if (args.dry_run === true) return toolText(`preflight ok: 1 moves\n- ${old.name}/${from} → ${next.name}/${to}`);
    copy = await next.create(to, note.text, note.tier);
  } catch (error) {
    if (error instanceof NoteCapReached) throw error;
    if (error instanceof MoveRefused && !error.uncertain) return toolError(`not moved: ${error.message}`);
    const why = error instanceof MoveRefused ? `${error.message}\n` : "";
    if (note === undefined) return toolError(`${why}not moved: ${old.name} could not be read just now; try again in a moment`);
    return toolError(`${why}the move could not be confirmed. The note is still at ${old.name}/${from}; look for a copy at ${next.name}/${to} before trying again`);
  }
  try {
    await old.trash(note);
  } catch (error) {
    const why = error instanceof MoveRefused ? error.message : "the workspace it left did not answer";
    return toolError(
      `copied, but the old one may still be there: ${why}\nThe copy is at ${next.name}/${copy.path}. Read ${old.name}/${from}: ` +
        "if it is still there, compare the two, then archive the one that isn't wanted. Don't move it again.",
    );
  }
  return toolText(
    `moved: ${old.name}/${from} → ${next.name}/${copy.path} (etag ${copy.etag})\nvisibility: ${copy.tier}\n` +
      `the old copy is in the trash of ${old.name}\nreferences: not rewritten across workspace boundaries${leftBehind(note.text)}`,
  );
}
