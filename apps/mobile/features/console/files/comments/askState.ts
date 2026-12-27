/**
 * What a thread waits on, as its reader is told (SUPA-493, `commentAsks.cjs`): a tag asks somebody, their reply answers,
 * and whoever asked accepts it by resolving. Read from the thread's own lines, so it says the same to everyone.
 */

import { commentAsks, resolvedOnlyBy, writerOf } from "@context/shared/src/commentAsks.cjs";
import { commentRoles, commentTags } from "@context/shared/src/commentTags.cjs";
import { authorShown } from "./dom";
import type { CommentThread } from "@context/shared/src/comments.cjs";
import { delegateLabel } from "./mentions";
import type { Mentionable } from "./tex/contract";

const bare = (name: string) => name.replace(/^@/, "").toLowerCase();

/**
 * Whether `viewer` may resolve it: resolving accepts the answer, so it is for whoever asked. A workspace owner may too,
 * so a thread whose asker has gone is never stuck. The rule the buttons follow; the agents' door refuses (`commentPeople.js`).
 */
export function mayResolve(thread: CommentThread, viewer: string | null, moderator: boolean): boolean {
  return viewer !== null && (moderator || resolvedOnlyBy(thread, viewer) === null);
}

/** One line on what it waits on, or null where nobody owes anything. */
export function askLine(thread: CommentThread, viewer: string | null, people: readonly Pick<Mentionable, "handle" | "name">[] = []): string | null {
  if (thread.status === "resolved") return null;
  const { asks } = commentAsks(thread);
  const me = viewer === null ? null : bare(viewer);
  const name = (key: string) => {
    if (bare(key) === me) return "you";
    const known = people.find((each) => bare(each.handle) === bare(key))?.name;
    // Not in the list: as they signed here, else as the tag was written.
    const signed = thread.events.map((each) => delegateLabel(each.author).name).find((each) => bare(writerOf(each).key) === bare(key));
    return known ?? (signed === undefined ? `@${bare(key)}` : authorShown(signed));
  };
  const mine = asks.find((ask) => ask.answered !== null && bare(ask.by) === me);
  if (mine !== undefined) return `${capital(name(mine.to))} answered. Resolve it, or ask again.`;
  const owed = asks.filter((ask) => ask.answered === null);
  if (owed.some((ask) => bare(ask.to) === me)) return "Waiting for your answer";
  if (owed.length > 0) return `Waiting for ${listed([...new Set(owed.map((ask) => name(ask.to)))])}`;
  return asks.length === 0 ? null : `Waiting for ${name(asks[0]!.by)} to accept the answer`;
}

/** Said under a new comment that names nobody: nobody is asked, so it is only told. */
export const NO_ONE_TAGGED = "No one is tagged, so no one will answer.";

/** A comment with words that ask nobody. Tex counts as somebody: it answers where it is tagged. */
export const untagged = (words: string): boolean => words.trim() !== "" && commentTags(words).length === 0 && commentRoles(words).length === 0;

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const listed = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
