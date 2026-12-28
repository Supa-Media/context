/**
 * Telling whether a note stored under a new note's name is that very note, from
 * a create whose answer never came (`sync.ts`).
 */

/** The server's date property keys (`apps/mcp/src/notes/dateProperties.js`). */
const DATE_LINE = /^(date created|created|date_created|created_at|date modified|modified|updated|date_modified|updated_at)\s*:/i;
const FRONT = /^---\r?\n((?:(?!---\s*\r?$).*\r?\n)*?)---[ \t]*(?:\r?\n|$)/m;

/** The note without its date properties: the server fills and adds them a few seconds after a save. */
function withoutDates(text: string): string {
  const front = text.startsWith("---") ? FRONT.exec(text) : null;
  if (front === null) return text;
  const kept = front[1]!.split(/\r?\n/).filter((line) => line.trim() !== "" && !DATE_LINE.test(line));
  const rest = text.slice(front[0].length);
  return kept.length === 0 ? rest : `---\n${kept.join("\n")}\n---\n${rest}`;
}

/** Whether `stored` holds what was `sent`, dates aside. */
export function sameNote(stored: string, sent: string): boolean {
  return stored === sent || withoutDates(stored) === withoutDates(sent);
}

/** How many unanswered texts are kept: the earliest ones and always the latest. */
const KEPT = 5;

/** `text` went out and no answer was heard. Any one of these may be what landed. */
export function rememberTried(tried: string[] | undefined, text: string): string[] {
  const before = tried ?? [];
  return before.includes(text) ? before : [...before.slice(0, KEPT - 1), text];
}
