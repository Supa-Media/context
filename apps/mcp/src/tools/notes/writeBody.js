/**
 * `write_note` with `insert: "append"` or `"prepend"` and no section: the content added to the note's body, the
 * note's other lines kept (decided 2026-11-30 after a whole note was replaced by what was meant to be added to it;
 * `docs/decisions/gateway-protocol/section-reads.md`).
 *
 * The body is the note after its front matter (a leading `---` block), without its machine blocks (its comments and
 * mail), so an append lands after the last line with words in it, before the blocks that end the note and never inside one, and a
 * prepend lands after the front matter and, when the body opens with a `# Title`, after that title. Saved through
 * `toolWriteNotePart` like a section write, so the same anchor checks, privacy, history and audit apply.
 */

import { lastOwnLine, noteStructure } from "../../notes/sections.js";

const blank = (line) => line.trim() === "";

/** `{ text }`: `before` with `args.content` added at the start or end of its body. */
export function insertIntoBody(before, args) {
  const structure = noteStructure(before);
  const { lines, headings, frontMatter, machine } = structure;
  const content = args.content.replace(/\n+$/, "");
  const bodyStart = frontMatter?.end ?? 0;
  if (args.insert === "append") {
    // Lines up to `last` (exclusive) are the body with words in it; the rest is trailing blanks and machine blocks.
    const last = lastOwnLine(structure, lines.length, bodyStart);
    const tail = lines.slice(last);
    const endsInBlock = machine.some((block) => block.start > last);
    // A machine block keeps one blank line above it; a note's own final newline is kept as it was.
    const rest = !endsInBlock ? tail : ["", ...tail.slice(tail.findIndex((line) => !blank(line)))];
    return { text: [...lines.slice(0, last), content, ...rest].join("\n") };
  }
  // Prepend: after the front matter, and after a `# Title` that opens the body.
  let at = bodyStart;
  while (at < lines.length && blank(lines[at])) at++;
  const title = headings.find((heading) => heading.line === at + 1 && heading.level === 1 && /^#\s/.test(lines[at]));
  const head = title ? [...lines.slice(0, at + 1), ""] : lines.slice(0, bodyStart);
  let from = title ? at + 1 : bodyStart;
  while (from < lines.length && blank(lines[from])) from++;
  const following = from < lines.length ? ["", ...lines.slice(from)] : lines.slice(title ? at + 1 : bodyStart);
  return { text: [...head, content, ...following].join("\n") };
}
