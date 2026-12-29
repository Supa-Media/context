/**
 * Who a message in a group asks (SUPA-493): a tag is an ask, and a message that tags no one asks nobody. A reply goes to
 * whoever is replied to, unless the writer picks someone else or no one. Pure, so each rule has its own test.
 */

import { shownName } from "./names";
import type { MailParty, MessageRow, OneThread } from "./types";

/** Who gets it, by id: undefined where the writer has not said, and empty where they took everyone off. */
export type Asked = readonly string[] | undefined;

/** What the box says while it asks nobody. */
export const NO_ONE = "No one is tagged, so no one will answer.";

const WORD = /[\p{L}\p{N}_-]/u;
/** Those of `parties` tagged in the words, "@Marlow" or "@pike", in the order they come. */
export function taggedIn(words: string, parties: readonly MailParty[]): string[] {
  const text = words.toLowerCase();
  const found = parties.flatMap((party) => {
    const names = [...new Set([party.name, shownName(party), party.id].map((name) => `@${name.replace(/^@/, "").toLowerCase()}`))];
    const places = names.flatMap((name) => {
      for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
        const [before, after] = [text[at - 1], text[at + name.length]];
        if ((before === undefined || !WORD.test(before)) && (after === undefined || !WORD.test(after))) return [at];
      }
      return [];
    });
    return places.length === 0 ? [] : [{ id: party.id, at: Math.min(...places) }];
  });
  return found.sort((a, b) => a.at - b.at).map(({ id }) => id);
}

/**
 * Who a reply goes to where the writer says nothing: whoever asked the reader, else whoever the reader has just asked and
 * is waiting on, else whoever wrote last. `talk` is oldest first.
 */
export function repliesTo(thread: Pick<OneThread, "waiting_on" | "answer"> | null, talk: readonly MessageRow[], me: string, parties: readonly MailParty[]): string | null {
  const here = (id: string | undefined) => (id !== undefined && parties.some((each) => each.id === id) ? id : null);
  const others = talk.filter((each) => each.from !== me && each.unsent === undefined);
  if (thread?.waiting_on === me && thread.answer === undefined) {
    const asker = here(others.findLast((each) => each.kind === "ask")?.from);
    if (asker !== null) return asker;
  }
  if (thread != null && thread.waiting_on !== me && talk.at(-1)?.from === me) {
    const asked = here(thread.waiting_on ?? undefined);
    if (asked !== null) return asked;
  }
  return here(others.findLast((each) => each.kind !== "topic" && each.kind !== "close")?.from);
}

/** Who this draft asks: those tagged in its words, else those picked, else `first`. A reply asks one. */
export function askedBy(draft: { words: string; to?: Asked }, parties: readonly MailParty[], { first = null, one = false }: { first?: string | null; one?: boolean } = {}): string[] {
  const tagged = taggedIn(draft.words, parties);
  const asked = tagged.length > 0 ? tagged : (draft.to?.filter((id) => parties.some((each) => each.id === id)) ?? (first === null ? [] : [first]));
  return one ? asked.slice(0, 1) : [...asked];
}

/** How a reply says it: to this one, or an update to no one. */
export const addressed = (asked: readonly string[]): { to: string } | { update: true } => (asked[0] === undefined ? { update: true } : { to: asked[0] });
