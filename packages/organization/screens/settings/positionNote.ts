/** A position's note: whether it can be edited here, and its fields written. Apart from the form, which only an open page needs. */
import type { Position } from "@context/organization/host/approvals";

export type PositionNote = Position & { path?: string; etag?: string; noteWritable?: boolean; handle?: string; order?: number };
export type EditablePositionNote = PositionNote & { path: string; etag: string };
// A position is a folder whose about.md is its note; a flat `<slug>.md` not yet moved still edits in place.
const positionPath = /^organization\/positions\/[a-z0-9-]+(?:\.md|\/about\.md)$/;

export function canEditPosition(position: PositionNote): position is EditablePositionNote {
  return (
    position.noteWritable === true &&
    typeof position.etag === "string" &&
    !!position.etag &&
    typeof position.path === "string" &&
    positionPath.test(position.path)
  );
}

export class PositionFormatError extends Error {}

export function writePositionFields(text: string, fields: Record<string, string | null>) {
  const block = /^(\uFEFF?---\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(text);
  if (!block || block.index !== 0)
    throw new PositionFormatError("The position note has no readable frontmatter.");
  const opening = block[1];
  const newline = opening.endsWith("\r\n") ? "\r\n" : "\n";
  const lines: string[] = block[2].match(/[^\r\n]*\r?\n/g) ?? [];
  for (const [key, value] of Object.entries(fields)) {
    // Position fields are top-level scalar properties. Leave unrelated lines
    // and the note body byte-for-byte intact.
    const target = new RegExp(`^(?:${key}|"${key}"|'${key}')[ \\t]*:`);
    const indices = lines.flatMap((line, index) => (target.test(line) ? [index] : []));
    const replacement = value === null ? null : `${key}: ${JSON.stringify(value)}`;
    if (indices.length === 0) {
      if (replacement !== null) lines.push(replacement + newline);
      continue;
    }
    const [index] = indices;
    const entry = lines[index];
    const ending = entry.endsWith("\r\n") ? "\r\n" : "\n";
    const tail = entry.slice(entry.indexOf(":") + 1, -ending.length);
    const inline = /^(?:\s*"(?:[^"\\]|\\.)*"|\s*'(?:[^']|'')*'|.*?)(\s+#.*)?$/.exec(tail);
    if (
      indices.length > 1 ||
      /^\s*[|>]/.test(tail) ||
      (lines[index + 1] != null && /^[ \t]+[^# \t]/.test(lines[index + 1])) ||
      !inline
    ) {
      throw new PositionFormatError("Open the position note in Files to edit its frontmatter.");
    }
    const comment = inline[1] ?? "";
    if (replacement === null) lines.splice(index, 1, ...(comment ? [comment + ending] : []));
    else lines[index] = replacement + comment + ending;
  }
  return opening + lines.join("") + text.slice(opening.length + block[2].length);
}
