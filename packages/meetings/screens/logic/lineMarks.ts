/**
 * The marks a line of the meeting's notes can start with, put in and taken out
 * by the keys over the keyboard, and carried on by Return.
 *
 * The field is a plain one, so a list is drawn with the characters a page has
 * for it, `•` and `☐`, and saved as the Markdown they stand for. A dash typed
 * at the head of a line becomes a bullet as it is typed.
 */
export type LineMark = "• " | "☐ ";

/** Saved notes, as the field draws them. */
export const asDrawn = (markdown: string) =>
  markdown
    .replace(/^(\s*)[-*+] \[ \] /gm, "$1☐ ")
    .replace(/^(\s*)[-*+] \[[xX]\] /gm, "$1☑ ")
    .replace(/^(\s*)[-*+] /gm, "$1• ");

/** What the field holds, as it is saved. */
export const asMarkdown = (drawn: string) =>
  drawn
    .replace(/^(\s*)☐ /gm, "$1- [ ] ")
    .replace(/^(\s*)☑ /gm, "$1- [x] ")
    .replace(/^(\s*)• /gm, "$1- ");

export interface Edit {
  text: string;
  /** Where the caret is after it. */
  caret: number;
}

/** Any list mark at the head of a line, with its indent: `  • `, `☐ `, `- `, `3. `. */
const MARK = /^(\s*)((?:[-*+•☐☑]|\d+[.)])\s)/;

/** The line the caret is on, given `mark`, or freed of it when it has it already. */
export function toggledLine(text: string, caret: number, mark: LineMark): Edit {
  const at = Math.max(0, Math.min(caret, text.length));
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const end = text.indexOf("\n", at) === -1 ? text.length : text.indexOf("\n", at);
  const line = text.slice(start, end);
  const had = MARK.exec(line);
  const indent = had?.[1] ?? "";
  const words = line.slice((had?.[0] ?? "").length);
  const next = had?.[2] === mark ? `${indent}${words}` : `${indent}${mark}${words}`;
  return {
    text: text.slice(0, start) + next + text.slice(end),
    caret: Math.max(start, at + next.length - line.length),
  };
}

/**
 * What a Return just typed becomes: the next line of the list it was in, or
 * the end of the list when that line held nothing. `null` for any other
 * change, a paste included, which is left exactly as it came.
 */
export function continuedLine(before: string, after: string): Edit | null {
  if (after.length !== before.length + 1) return null;
  let at = 0;
  while (at < before.length && before[at] === after[at]) at += 1;
  if (after[at] !== "\n" || after.slice(at + 1) !== before.slice(at)) return null;
  const start = before.lastIndexOf("\n", at - 1) + 1;
  const line = before.slice(start, at);
  const mark = MARK.exec(line);
  if (mark === null) return null;
  if (line === mark[0]) return { text: before.slice(0, start) + before.slice(at), caret: start };
  const number = /^(\d+)([.)])\s/.exec(mark[2]!);
  const lead = number === null ? mark[2]!.replace("☑", "☐") : `${Number(number[1]) + 1}${number[2]} `;
  const next = `${mark[1]}${lead}`;
  return { text: after.slice(0, at + 1) + next + after.slice(at + 1), caret: at + 1 + next.length };
}

/** The space just typed after a dash at the head of a line makes it a bullet; `null` for any other change. */
export function drawnMark(before: string, after: string): Edit | null {
  if (after.length !== before.length + 1) return null;
  let at = 0;
  while (at < before.length && before[at] === after[at]) at += 1;
  if (after[at] !== " " || after.slice(at + 1) !== before.slice(at)) return null;
  const start = after.lastIndexOf("\n", at - 1) + 1;
  const typed = /^(\s*)(?:[-*+]|• ?\[ ?\]) $/.exec(after.slice(start, at + 1));
  if (typed === null) return null;
  const next = `${typed[1]}${typed[0].includes("[") ? "☐" : "•"} `;
  return { text: after.slice(0, start) + next + after.slice(at + 1), caret: start + next.length };
}
