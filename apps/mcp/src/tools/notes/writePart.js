import { isDrawingPath } from "../../../../../packages/drawings/src/excalidraw.js";
import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";
import { parsePlacedEtag } from "../etagPlace.js";
import { noteWriteTarget } from "../../../../../packages/sdk/identity.js";
import { propertyEdit } from "../../../../../packages/sdk/propertyEdit.js";
/**
 * `write_note` for part of a note: one section replaced, added to at its end
 * or start, the note's body added to at its end or start (`insert` with no
 * section, `writeBody.js`), or find-and-replace edits (decided by the owner, 2026-11-23;
 * `docs/decisions/gateway-protocol/section-reads.md`).
 *
 * The agent sends a part; the gateway builds the whole new text from the note
 * as it stands and saves it through `toolWriteNote` like any whole save, so
 * privacy, history, audit and the collaboration merge stay one route.
 *
 * What guards each kind:
 *
 *  - **Replacing a section** overwrites lines the agent may not have read, so it
 *    takes the etag its section read gave. If the note changed since, it still
 *    lands when that section's own text is unchanged (the hash on the etag,
 *    `partialEtag.js`); otherwise it is refused with only that section as it is now.
 *  - **Appending or prepending** to a section, and **edits**, need no etag (the
 *    owner's choice, 2026-11-23): an edit's `old` must occur exactly once, so an
 *    edit made stale by somebody else's change simply finds nothing and changes
 *    nothing, as Claude Code's `Edit` does.
 *  - Nothing may reach a note's machine blocks (its comments and mail), or take
 *    out a comment's anchor, so a part write can never lose a thread.
 */

import { toolError, toolText } from "../results.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { findSection, noteStructure } from "../../notes/sections.js";
import { textHash, writesPart } from "../partialEtag.js";
import { insertIntoBody } from "./writeBody.js";

export { writesPart };

/** At most this many edits in one call. */
export const MAX_EDITS = 20;

const INSERTS = new Set(["replace", "append", "prepend"]);
const COMMENT_ANCHOR = /<!--\/?c:[A-Za-z0-9_-]+-->/g;

/**
 * A write as its fields mean it, when a client that fills every field it is shown left some blank (Grok,
 * 2026-11-25): `section: ""` names no section, and `content: ""` beside edits is the body field left empty, since
 * edits carry their own text. A blank content with no edits is still a note emptied on purpose.
 */
export function withoutBlankPart(args) {
  if (!args || typeof args !== "object") return args;
  const blank = (value) => typeof value === "string" && value.trim() === "";
  const dropSection = blank(args.section);
  const dropContent = args.edits !== undefined && blank(args.content);
  if (!dropSection && !dropContent) return args;
  const out = { ...args };
  if (dropSection) delete out.section;
  if (dropContent) delete out.content;
  return out;
}

export async function toolWriteNotePart(store, scope, rules, overrides, args, options = {}) {
  const shape = checkShape(args);
  if (shape) return toolError(shape);
  // The note as a whole read gives it to this caller: the same privacy check, the live text while somebody types.
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read.isError && addsToBody(args) && /^not found$/.test(read.content?.[0]?.text ?? "")) {
    // Nothing to add to: the content is the new note, saved as any tool's whole save is (and guarded as one).
    const { insert: _insert, ...rest } = args;
    return toolWriteNote(store, scope, rules, overrides, rest, { ...options, guardShrink: true });
  }
  if (read.isError) return read;
  const opened = read.opened;
  if (!opened || typeof opened.text !== "string") return toolError("this note cannot be changed in parts: write it whole.");
  if (opened.encrypted) return toolError("an encrypted note is changed whole: read it and write the whole note.");
  if (isDrawingPath(args.path)) return toolError("a drawing has no sections: open it in the app to change it, then try again.");
  const current = /^etag: (\S+)$/m.exec(read.content?.[0]?.text ?? "")?.[1];
  const before = opened.text;
  if (args.properties !== undefined && (!current || bareVersion(args.expected_etag) !== bareVersion(current))) {
    return toolError("conflict: read the note again and pass its current expected_etag.");
  }
  if (args.properties !== undefined) {
    const selected = parsePlacedEtag(args.expected_etag)?.noteId;
    const target = propertyEdit.sameNote(selected, opened.noteId) && await noteWriteTarget(store, args.path, selected);
    if (!target) return toolError("conflict: read the note again and pass its complete expected_etag.");
    store = target;
  }
  if (args.properties !== undefined && store.capabilities?.conditionalWrite !== true) {
    return toolError("this storage does not support conditional writes. Open the note to edit it.");
  }
  const built = partEdit(before, args, current);
  if (built.error) return toolError(built.error);
  if (built.unchanged) return { ...toolText(built.unchanged), structuredContent: { unchanged: true } };
  const { section, insert, edits, properties, expected_etag: _read, expected_part_hash: _hash, ...rest } = args;
  const save = properties === undefined ? options : { ...options, selectedPath: args.path };
  const written = await toolWriteNote(store, scope, rules, overrides, { ...rest, content: built.text, expected_etag: current }, save);
  if (written.isError && /^conflict/.test(written.content?.[0]?.text ?? "")) {
    if (properties !== undefined) return toolError("conflict: the save could not be confirmed. Read the note again before retrying.");
    // Somebody saved between the read above and this write. The conflict answer carries the whole note; this is a part.
    return toolError("conflict: the note changed while this was being saved. Nothing was written; call it again.");
  }
  return written;
}

/**
 * The whole new text a part write makes of the note as it stands, from words alone: `{ text }`, `{ error }`, or
 * `{ unchanged }` for properties that already match. Both the gateway's own notes and a Mac's are changed by it.
 */
export function partEdit(before, args, current) {
  const built = args.properties !== undefined
    ? propertyEdit.apply(before, args.properties.map(({ key, value }) => [key, value]))
    : args.edits !== undefined ? applyEdits(before, args) : addsToBody(args) ? insertIntoBody(before, args) : replaceSection(before, args, current);
  if (built.error) return built;
  if (built.text === before && args.properties !== undefined) return { unchanged: "nothing would change: the properties already match." };
  if (built.text === before) return { error: "nothing would change: the note already says that. Nothing was written; read it again before you change it." };
  const commentsBefore = (before.match(COMMENT_ANCHOR) ?? []).length;
  if ((built.text.match(COMMENT_ANCHOR) ?? []).length < commentsBefore) {
    return { error: "refused: this would take out a comment's anchor (<!--c:…-->) and leave its thread hanging. Nothing was written; keep the markers, or resolve the comment first." };
  }
  return { text: built.text };
}

/** `insert: "append"` or `"prepend"` with no section and no edits: added to the note's body (`writeBody.js`). */
export function addsToBody(args) {
  return args.section === undefined && args.edits === undefined && (args.insert === "append" || args.insert === "prepend");
}

export function checkShape(args) {
  if (args.properties !== undefined) {
    if (Object.keys(args).some((key) => !["properties", "path", "expected_etag", "context", "mailbox"].includes(key))) {
      return "properties takes only a note path and its expected_etag. Leave out content and other edits.";
    }
    if (!isNotePath(args.path) || !args.expected_etag) return "properties needs a Markdown note and its expected_etag.";
    if (!Array.isArray(args.properties) || !args.properties.length || args.properties.length > propertyEdit.schema.maxItems ||
        args.properties.some((entry) => !entry || typeof entry.key !== "string" || entry.value === undefined)) {
      return "properties takes a list of key and value pairs.";
    }
    return null;
  }
  if (args.section !== undefined && args.edits !== undefined && args.insert !== undefined) {
    return "edits take no insert: pass section with insert, or edits (with section to look only there), not all three.";
  }
  if (args.edits !== undefined) {
    if (!Array.isArray(args.edits) || args.edits.length === 0) return "edits is a list of { old, new }: pass at least one.";
    if (args.edits.length > MAX_EDITS) return `at most ${MAX_EDITS} edits in one call: split them into smaller calls.`;
    for (const [at, edit] of args.edits.entries()) {
      if (!edit || typeof edit.old !== "string" || typeof edit.new !== "string") return `edit ${at + 1} needs old and new, both text.`;
      if (edit.old === "") return `edit ${at + 1} has an empty old: name the exact words to change. To add text, use section with insert: "append".`;
    }
    if (args.content !== undefined) return "edits carry their own text: leave content out.";
    return null;
  }
  if (typeof args.content !== "string") return args.section === undefined ? "content is the text to add: pass it with insert." : "content is the section's new text: pass it with section.";
  if (args.insert !== undefined && !INSERTS.has(args.insert)) return 'insert is "replace" (the default), "append" or "prepend".';
  return null;
}

/** The section a write names, as lines `start..end`, from the note's current text. */
function sectionOf(structure, query) {
  const found = findSection(structure, query);
  if (found.error) return { error: found.error };
  return found;
}

function replaceSection(text, args, currentEtag) {
  const structure = noteStructure(text);
  const found = sectionOf(structure, args.section);
  if (found.error) return found;
  const { lines } = structure;
  const own = lines.slice(found.start - 1, found.end);
  const insert = args.insert ?? "replace";
  const content = args.content.replace(/\n+$/, "");
  if (insert === "replace") {
    // A replace overwrites lines: it needs the version that was read, or that section unchanged since.
    const stale = typeof args.expected_etag !== "string" || args.expected_etag !== bareVersion(currentEtag);
    if (stale) {
      const unchanged = typeof args.expected_part_hash === "string" && args.expected_part_hash === textHash(own.join("\n"));
      if (!unchanged) {
        const why = typeof args.expected_etag !== "string" ? "replacing a section needs the etag its section read gave" : "this section changed since you read it";
        return { error: `conflict: ${why}. Nothing was written; read the section again, then write it back with the etag that read gives. The section as it is now:\n\n${own.join("\n")}` };
      }
    }
    return { text: [...lines.slice(0, found.start - 1), content, ...lines.slice(found.end)].join("\n") };
  }
  if (insert === "append") return { text: [...lines.slice(0, found.last), content, ...lines.slice(found.last)].join("\n") };
  return { text: [...lines.slice(0, found.start), content, ...lines.slice(found.start)].join("\n") };
}

/** The version an etag names, without its place (`@name/id:`), as `toolReadNote`'s header gives it. */
function bareVersion(etag) {
  return typeof etag === "string" ? etag.replace(/^@[a-z0-9][a-z0-9-]*(?:\/[A-Za-z0-9_-]+)?:/s, "") : etag;
}

function applyEdits(text, args) {
  const structure = noteStructure(text);
  // Where edits may look: one section when named, else the whole note, and never in its machine blocks.
  let start = 0;
  let end = text.length;
  if (args.section !== undefined) {
    const found = sectionOf(structure, args.section);
    if (found.error) return found;
    start = offsetOfLine(structure.lines, found.start);
    end = offsetOfLine(structure.lines, found.last + 1) - (found.last < structure.lines.length ? 1 : 0);
  }
  // The text in pieces: `own` ones are edited, the rest (outside the section, and each machine block) go back as they were.
  const pieces = [{ text: text.slice(0, start), own: false }];
  let from = start;
  for (const block of structure.machine) {
    const blockStart = offsetOfLine(structure.lines, block.start);
    if (blockStart < start || blockStart >= end) continue;
    const blockEnd = offsetOfLine(structure.lines, block.end + 1);
    pieces.push({ text: text.slice(from, blockStart), own: true }, { text: text.slice(blockStart, blockEnd), own: false });
    from = blockEnd;
  }
  pieces.push({ text: text.slice(from, Math.max(from, end)), own: true }, { text: text.slice(Math.max(from, end)), own: false });
  for (const [at, edit] of args.edits.entries()) {
    const found = occurrences(pieces, edit.old);
    const where = args.section !== undefined ? "in that section" : "in the note";
    if (found.length === 0) {
      return { error: `edit ${at + 1}: 0 matches for its old text ${where}. Nothing was written; read the part again and copy the words exactly.` };
    }
    if (found.length > 1 && edit.replace_all !== true) {
      const now = joined(pieces);
      const lines = found.slice(0, 10).map((index) => `L${lineAt(now, index)}`);
      return { error: `edit ${at + 1}: ${found.length} matches ${where}, at ${lines.join(", ")}. Nothing was written; add words around it so it matches once, or pass replace_all: true.` };
    }
    // Every match is replaced: there is one, or replace_all asked for them all.
    for (const piece of pieces) if (piece.own) piece.text = piece.text.split(edit.old).join(edit.new);
  }
  return { text: joined(pieces) };
}

const joined = (pieces) => pieces.map((piece) => piece.text).join("");

/** Where `needle` is in the pieces an edit may change, as offsets in the whole text. A match never spans two pieces. */
function occurrences(pieces, needle) {
  const found = [];
  let offset = 0;
  for (const { text, own } of pieces) {
    if (own) for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) found.push(offset + at);
    offset += text.length;
  }
  return found;
}

/** The character offset where 1-based `line` starts (the text's length past its last line). */
function offsetOfLine(lines, line) {
  let offset = 0;
  for (let at = 0; at < line - 1 && at < lines.length; at++) offset += lines[at].length + 1;
  return Math.min(offset, lines.join("\n").length);
}

function lineAt(text, offset) {
  let line = 1;
  for (let at = 0; at < offset; at++) if (text.charCodeAt(at) === 10) line++;
  return line;
}
