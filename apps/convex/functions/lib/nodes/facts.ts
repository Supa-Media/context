/**
 * What is said about notes' facts (links and front matter), which each workspace's object reads from the text it holds
 * (`objectFacts.ts`; `docs/decisions/storage-and-credentials/facts-in-objects.md`). Convex kept a copy of them beside
 * its rows, filled by a chain that followed the change log, until every workspace was on its object (2026-12-31).
 */

/** Paths one ask for props names: few enough that their props stay well inside one answer. */
export const PROPS_AT_PATHS = 100;
/** Days of chaos scores kept, as the search database kept them: enough for "this week" and "this month". */
export const CHAOS_DAYS = 35;

/** `YYYY-MM-DD` in UTC. */
export function dayOf(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** A note the facts follow: Markdown, as the D1 tables counted one. */
export function isFactNote(path: string): boolean {
  return path.endsWith(".md");
}
