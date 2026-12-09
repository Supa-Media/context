import { properties } from "../frontmatter";

/**
 * The plain line a starter note reads under its name (SUPA-205).
 *
 * A new workspace opens on three starter notes instead of a blank page. Each
 * carries `starter: web` (the plain three a web sign-up gets) or `starter: tex`
 * (filled from that person's own chats with Tex). The reader says which in one
 * muted line of words: no pill, no dot, no pop-up (UI guide sections 3 and 7;
 * the approved mock is in the brief, projects/context-starter-notes/brief.md).
 *
 * Any other value, or none, draws nothing: the line is a statement about where
 * the words came from, and a value we do not know is not one we can make.
 */
export const STARTER_KEY = "starter";

export function starterLineWords(frontmatter: string): string | null {
  const row = properties(frontmatter).find((property) => property.key === STARTER_KEY);
  if (row === undefined) return null;
  const value = row.value.trim().toLowerCase();
  if (value === "web") return "Starter note";
  if (value === "tex") return "Starter note · from your chats with Tex";
  return null;
}

/**
 * Whether the frontmatter holds nothing but the starter mark.
 *
 * The Properties row opens on "1 property" for a note with one field; on a
 * starter note that row would be the first thing a new person meets, about a
 * key they never wrote. So a note whose only field is `starter:` shows the line
 * and no Properties row. The key stays in the file, untouched.
 */
export function onlyStarterMark(frontmatter: string): boolean {
  const rows = properties(frontmatter);
  return rows.length > 0 && rows.every((row) => row.key === STARTER_KEY);
}
