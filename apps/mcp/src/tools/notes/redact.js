/**
 * `write_note { path, redact }` (through the six tools, `write { path, args: { redact } }`): an owner takes words out of a note for good (`docs/decisions/collaboration.md`,
 * "An owner may purge a note's earlier versions"). Asked for when a note quoted somebody's personal details and its earlier versions still held
 * them after the words were edited out.
 *
 *  - `redact: { purge: true }` purges the note's earlier versions: its editing history (`@context/collaboration`
 *    `purgeHistory`) goes, its text stays as it reads now.
 *  - `redact: { phrase, with? }` first rewrites every appearance of `phrase` in the note, its comments and its mail
 *    lines included, to `with` (`[redacted]` when not given), saved through `toolWriteNote` like any save, then purges.
 *
 * Only a workspace owner, checked here on the role the gateway resolved for the context the call reached, never on an
 * argument. The note is read through `toolReadNote`, so a note the caller may not see is "not found" as anywhere else,
 * and the call reaches only the context it was routed to. The audit line names the acting identity and says how many
 * appearances were rewritten and how many records went; it never carries the phrase, its replacement or any text.
 */

import { CollaborationError, purgeHistory, supported as collaborationSupported } from "@context/collaboration";
import { recordChange } from "../../activity/record.js";
import { toolError, toolText, writePermissionError } from "../results.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";

/** The longest phrase or replacement one call takes. */
export const MAX_PHRASE = 2_000;
/** What a phrase becomes when no replacement is given. */
export const REDACTED = "[redacted]";
/** Purge attempts when a save keeps landing meanwhile. */
const PURGE_TRIES = 3;
const MACHINE_MARK = /<!--|-->|```/;

function shapeError(redact) {
  if (!redact || typeof redact !== "object" || Array.isArray(redact)) return "redact takes { purge: true } or { phrase, with? }.";
  const known = new Set(["purge", "phrase", "with"]);
  const unknown = Object.keys(redact).filter((key) => !known.has(key));
  if (unknown.length) return `redact takes purge, phrase and with, not ${unknown.join(", ")}.`;
  if (redact.phrase === undefined) {
    if (redact.purge !== true) return "redact needs purge: true to purge the note's earlier versions, or a phrase to take out first.";
    if (redact.with !== undefined) return "with is the phrase's replacement: pass it beside phrase.";
    return null;
  }
  if (typeof redact.phrase !== "string" || redact.phrase.trim() === "") return "phrase is the exact words to take out, as text.";
  if (redact.phrase.length > MAX_PHRASE) return `phrase is at most ${MAX_PHRASE} characters.`;
  if (redact.with !== undefined && typeof redact.with !== "string") return "with is the text that takes the phrase's place.";
  if ((redact.with ?? "").length > MAX_PHRASE) return `with is at most ${MAX_PHRASE} characters.`;
  if (redact.with !== undefined && redact.with.includes(redact.phrase)) return "with may not contain the phrase it replaces.";
  // A comment's anchor, a mail or comment block's fence: rewriting one would break the thread or the block, not a word.
  if (MACHINE_MARK.test(redact.phrase) || MACHINE_MARK.test(redact.with ?? "")) return "phrase and with are words: they may not hold <!--, --> or ```.";
  return null;
}

function occurrences(text, phrase) {
  let count = 0;
  for (let at = text.indexOf(phrase); at !== -1; at = text.indexOf(phrase, at + phrase.length)) count += 1;
  return count;
}

/** The caller is an owner of the context the call reached, as a person's own grant: never a group chat's. */
function ownerOf(store) {
  return store?.actor?.role === "owner" && store.actor.groupChat !== true;
}

async function purgeWithRetry(store, path) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await purgeHistory(store, path);
    } catch (error) {
      if (!(error instanceof CollaborationError) || error.code !== "PURGE_CONFLICT" || attempt >= PURGE_TRIES) throw error;
    }
  }
}

export async function toolRedactNote(store, scope, rules, overrides, args) {
  const shape = shapeError(args.redact);
  if (shape) return toolError(shape);
  if (args.content !== undefined || args.edits !== undefined || args.section !== undefined) return toolError("redact is its own change: pass it without content, edits or section.");
  if (!ownerOf(store)) return toolError("refused: only an owner of this workspace can purge a note's history. Nothing was changed; ask one of its owners.");
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read.isError) return read;
  const opened = read.opened;
  if (!opened || typeof opened.text !== "string" || typeof opened.path !== "string") return toolError("this note cannot be redacted: it is not a text note.");
  const path = opened.path;
  // Its history is as much the note as its words: a note this connection only reads keeps both.
  if ((store.readOnlyAt?.(path) === true || store.keptAt?.(path) === true)) return writePermissionError("write destination");
  if (path.startsWith("tex/")) return toolError("a note in tex/ lives in Tex's own store, which keeps no editing history here. Nothing was changed.");
  if (opened.encrypted) return toolError("an encrypted note keeps no editing history to purge. To take words out of its text, write the note whole without them. That leaves its comments as they are: delete the comment that holds the words, or decrypt the note (manage encrypt, encrypted: false) and call redact again.");
  if (/^kind: drawing$/m.test(read.content?.[0]?.text ?? "")) return toolError("a drawing is redacted in the app: open it there to change it.");

  const phrase = args.redact.phrase;
  let replaced = 0;
  if (typeof phrase === "string") {
    replaced = occurrences(opened.text, phrase);
    if (replaced > 0) {
      const etag = /^etag: (\S+)$/m.exec(read.content?.[0]?.text ?? "")?.[1];
      const text = opened.text.split(phrase).join(args.redact.with ?? REDACTED);
      // `mailOwn`: a save never rewrites mail lines but here, where the owner takes the phrase out of them too. Only the
      // phrase changes, and it may hold no fence, so every line keeps its time and sender.
      // `commentsOwn`: the same for the words inside a comment, which any other save puts back (`writeComments.js`).
      const written = await toolWriteNote(store, scope, rules, overrides, { path, content: text, expected_etag: etag }, { mailOwn: true, commentsOwn: true });
      if (written.isError) {
        const said = written.content?.[0]?.text ?? "";
        return toolError(/^conflict/.test(said) ? "conflict: the note changed while it was being redacted. Nothing was purged; call it again." : said);
      }
    }
  }

  let purged = { purged: false };
  if (collaborationSupported(store)) {
    try {
      purged = await purgeWithRetry(store, path);
    } catch (error) {
      const code = error instanceof CollaborationError ? error.code : "PURGE_FAILED";
      await recordChange(store, "redact_note", scope, [path], { replaced, purged: false, error: code, team_visible: false }).catch(() => {});
      return toolError(
        `${replaced > 0 ? `the phrase was taken out of the note (${replaced}), but ` : ""}its earlier versions could not be purged right now (${code}). Call it again with redact: { purge: true }.`,
      );
    }
  }
  const removed = purged.purged ? purged.removed + 2 : 0;
  await recordChange(store, "redact_note", scope, [path], { replaced, purged: purged.purged === true, removed, team_visible: false });
  const lines = [
    `path: ${path}`,
    ...(typeof phrase === "string" ? [replaced > 0 ? `replaced: ${replaced}` : "replaced: 0 (the phrase is not in the note as it reads now)"] : []),
    purged.purged
      ? `purged: the note's earlier versions are gone (${removed} records). The next edit starts its history again from the text as it reads now; a device still holding the old version reopens the note.`
      : "purged: nothing to purge, the note keeps no earlier versions.",
    "Copies outside Context are not reached: a device's offline copy until it reopens the note, and anything already exported or sent.",
  ];
  return toolText(lines.join("\n"));
}
