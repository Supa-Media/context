/**
 * When a page may draw, worked out without React: what it needs is in, all of it, for the page that is open.
 *
 * An app page used to be handed whatever had arrived, and each decided for itself what to make of the rest. A list not
 * answered yet looked like an empty one, and the last workspace's rows stood in for the next one's (Seyi, 2027-01-02:
 * "change the sdk so that these jumpy views are not possible"). Here "not answered", "none" and "couldn't say" are
 * three different things, and the page's own code is only ever run with answers.
 */

/** One thing a page draws from. Make it with `answered`, `unanswered` or `refused`, never by hand. */
export type Need<T> =
  | { readonly is: "waiting"; /** What the page may draw once it has waited long enough: nobody could say. */ readonly without?: { readonly value: T } }
  | { readonly is: "answer"; readonly value: T; /** From this device, with a newer answer on its way. */ readonly checking: boolean }
  | { readonly is: "refused"; readonly why: string };

export type Needs = Readonly<Record<string, Need<unknown>>>;
/** What the page is drawn with: every need's value, and no way to ask whether it has come. */
export type Values<N extends Needs> = { readonly [K in keyof N]: N[K] extends Need<infer T> ? T : never };

export const answered = <T>(value: T, checking = false): Need<T> => ({ is: "answer", value, checking });
/** With nothing given, the page never draws without it: it goes on waiting. */
export function unanswered<T>(...without: [] | [value: T]): Need<T> {
  return without.length === 0 ? { is: "waiting" } : { is: "waiting", without: { value: without[0] } };
}
export const refused = (why: string): Need<never> => ({ is: "refused", why });

/** What was last drawn for one page. */
export interface Drawn<V = unknown> {
  readonly values: V;
  /** The needs whose newer answers were still on their way. */
  readonly checking: string;
  /** Drawn without something nobody could say, having waited for it once. It doesn't wait again. */
  readonly late: boolean;
}

export type Turn<V> =
  | { readonly draw: "page"; readonly drawn: Drawn<V>; /** More is on its way, and is drawn with the rest of it. */ readonly held: boolean }
  | { readonly draw: "waiting" }
  | { readonly draw: "refused"; readonly why: string };

/**
 * What to draw now. `last` is what this same page was last drawn from, and `late` is that it has waited long enough.
 *
 * A page that has drawn is never put back to waiting: what it has stays until there is something newer. Newer answers
 * that come one by one are drawn together, when the last of them is in. What the person changed themselves changes no
 * need from waiting to answered, so it is drawn at once.
 */
export function turn<N extends Needs>(needs: N, last: Drawn<Values<N>> | null, late: boolean): Turn<Values<N>> {
  const all = Object.entries(needs);
  const no = all.find(([, need]) => need.is === "refused");
  // Refused is an answer: nothing read before it is drawn again.
  if (no !== undefined) return { draw: "refused", why: (no[1] as { why: string }).why };
  // What was really answered is never swapped for what to draw without it.
  const gaveUp = last === null ? late : last.late;
  let without = false;
  const values: Record<string, unknown> = {};
  const checking: string[] = [];
  for (const [name, need] of all) {
    if (need.is === "answer") {
      values[name] = need.value;
      if (need.checking) checking.push(name);
    } else if (need.is === "waiting" && gaveUp && need.without !== undefined) {
      values[name] = need.without.value;
      without = true;
    } else return last === null ? { draw: "waiting" } : { draw: "page", drawn: last, held: true };
  }
  const now: Drawn<Values<N>> = { values: values as Values<N>, checking: checking.join(), late: without };
  // Some of what was being checked is in and some is not: one change, drawn when it is whole.
  const partly = last !== null && !late && checking.length > 0 && now.checking !== last.checking;
  return partly ? { draw: "page", drawn: last, held: true } : { draw: "page", drawn: now, held: false };
}

/** What each page was last drawn from, for as long as this is kept: coming back to one waits for nothing. */
export interface PageMemory {
  read(key: string): Drawn | null;
  keep(key: string, drawn: Drawn): void;
  forget(key: string): void;
}

/** Hold one per signed-in person, and drop it with them. In memory only. */
export function createPageMemory(most = 30): PageMemory {
  const kept = new Map<string, Drawn>();
  return {
    read: (key) => kept.get(key) ?? null,
    keep(key, drawn) {
      kept.delete(key);
      kept.set(key, drawn);
      if (kept.size > most) kept.delete(kept.keys().next().value!);
    },
    forget: (key) => void kept.delete(key),
  };
}
