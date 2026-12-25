/**
 * The Asks list as rows leave it and come back (SUPA-292): pure moves on what the store holds. A close and an undo are
 * both drawn before the server has answered, so a read meanwhile is held to what is on its way.
 */

import type { HeldAsks } from "./held";
import type { AskRow, AsksPage } from "./types";
import { join } from "./words";

/** The parts of the list. */
export type Section = "you" | "directs" | "team" | "later";
export type Taken = Record<Section, AskRow[]>;

export const each = <T>(of: (section: Section) => T): Record<Section, T> => ({ you: of("you"), directs: of("directs"), team: of("team"), later: of("later") });
export const rowsOf = (taken: Taken): AskRow[] => [...taken.you, ...taken.directs, ...taken.team, ...taken.later];
/** The parts the counts count: what was put off is in none of them. */
const counted = <T>(of: (section: "you" | "directs" | "team") => T) => ({ you: of("you"), directs: of("directs"), team: of("team") });
export const NONE: Taken = { you: [], directs: [], team: [], later: [] };
export const only = (taken: Taken, asks: ReadonlySet<string>): Taken => each((of) => taken[of].filter((row) => asks.has(row.ask)));
/** The same ask: it may come back under its own number where it had only its thread's. */
const same = (a: AskRow, b: AskRow) => a.ask === b.ask || (a.thread !== null && a.thread === b.thread);

/** Rows out of the list, with its counts. */
export function take(asks: HeldAsks, gone: ReadonlySet<string>): { asks: HeldAsks; taken: Taken } {
  const { sections, counts } = asks;
  if (sections === null) return { asks, taken: NONE };
  const taken = only(sections, gone);
  return {
    asks: { ...asks, sections: each((of) => sections[of].filter((row) => !gone.has(row.ask))), counts: counts && { ...counts, ...counted((of) => Math.max(0, counts[of] - taken[of].length)) } },
    taken,
  };
}

/** Rows back in it, but for any that is there already. The list is drawn in its own order, so where in it is no matter. */
export function putBack(asks: HeldAsks, taken: Taken): HeldAsks {
  const { sections, counts } = asks;
  if (sections === null) return asks;
  const back = each((of) => taken[of].filter((row) => !sections[of].some((had) => same(had, row))));
  return { ...asks, sections: each((of) => [...sections[of], ...back[of]]), counts: counts && { ...counts, ...counted((of) => counts[of] + back[of].length) } };
}

/** Two pages as one: the later one's counts and place are the ones to go on from. */
export const joined = (page: AsksPage, after: AsksPage): AsksPage => ({
  ...after,
  people: { ...page.people, ...after.people },
  ...each((of) => join(page[of], after[of], (row) => row.ask)),
});

/** A page as read, without what is on its way out: that is still in it until its close lands. */
export function staying(page: AsksPage, leaving: ReadonlySet<string>): Pick<AsksPage, Section | "counts"> {
  const rows = each((of) => page[of].filter((row) => !leaving.has(row.ask)));
  return { ...rows, counts: { ...page.counts, ...counted((of) => Math.max(0, page.counts[of] - (page[of].length - rows[of].length))) } };
}
