/**
 * When a page may draw, worked out without React: what it needs is in, all of it, for the page that is open.
 *
 * An app page used to be handed whatever had arrived, and each decided for itself what to make of the rest. A list not
 * answered yet looked like an empty one, and the last workspace's rows stood in for the next one's (Seyi, 2027-01-02:
 * "change the sdk so that these jumpy views are not possible"). Here "not answered", "none" and "couldn't say" are
 * three different things, and the page's own code is only ever run with answers.
 */
import { createContext } from "react";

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
  /** The needs still being answered when it was drawn. */
  readonly open: readonly string[];
  /** Those of them nobody had answered at all: drawn with what to draw without them. */
  readonly without: readonly string[];
  /** The clearance it was drawn for. */
  readonly as?: string;
}

export type Turn<V> =
  | { readonly draw: "page"; readonly drawn: Drawn<V>; /** Some of a newer page is in, and is drawn with the rest of it. */ readonly held: boolean }
  | { readonly draw: "waiting" }
  | { readonly draw: "refused"; readonly why: string };

/**
 * What to draw now. `last` is what this same page was last drawn from, and `late` is that it has waited long enough.
 *
 * A page that has drawn is never put back to waiting: a need asked again keeps its last answer until the next is in.
 * Newer answers that come one by one are drawn together, when the last of them is in or the wait is over. While nothing
 * starts or finishes being answered, a change is the person's own, or the page's whole news, and is drawn at once.
 */
export function turn<N extends Needs>(needs: N, last: Drawn<Values<N>> | null, late: boolean): Turn<Values<N>> {
  const values: Record<string, unknown> = {};
  const open: string[] = [];
  const without: string[] = [];
  let missing = false;
  for (const [name, need] of Object.entries(needs)) {
    // An answer like any other: nothing read before it is drawn again.
    if (need.is === "refused") return { draw: "refused", why: need.why };
    if (need.is === "answer") {
      values[name] = need.value;
      if (need.checking) open.push(name);
      continue;
    }
    open.push(name);
    if (last !== null && name in (last.values as object) && !last.without.includes(name)) values[name] = (last.values as Record<string, unknown>)[name];
    else if (need.without !== undefined && (late || last !== null)) {
      values[name] = need.without.value;
      without.push(name);
    } else missing = true;
  }
  if (missing) return last === null ? { draw: "waiting" } : { draw: "page", drawn: last, held: true };
  const now: Drawn<Values<N>> = { values: values as Values<N>, open, without };
  const partly = last !== null && !late && open.length > 0 && open.join() !== last.open.join();
  return partly ? { draw: "page", drawn: last, held: true } : { draw: "page", drawn: now, held: false };
}

/** Which pages have nothing of their own on screen yet, for what must not start before they do. */
export interface PageWaits {
  /** A page says it has nothing of its own on screen yet, until the function it gets back is called. */
  waits(): () => void;
  /** Calls once no page is waiting, at once if none is, and returns how to stop listening. */
  whenDrawn(then: () => void): () => void;
}

export function createPageWaits(): PageWaits {
  const listeners = new Set<() => void>();
  let waiting = 0;
  return {
    waits() {
      let over = false;
      waiting += 1;
      return () => {
        if (over) return;
        over = true;
        waiting -= 1;
        if (waiting > 0) return;
        const told = [...listeners];
        listeners.clear();
        for (const each of told) each();
      };
    },
    whenDrawn(then) {
      if (waiting === 0) then();
      else listeners.add(then);
      return () => void listeners.delete(then);
    },
  };
}

/** What moves a page onto the screen, around it: it starts when the page inside has drawn (`PageSlide` in the host). */
export const PageArrival = createContext<PageWaits | null>(null);

/** What each page was last drawn from: coming back to one waits for nothing. */
export interface PageMemory extends PageWaits {
  read(key: string): Drawn | null;
  keep(key: string, drawn: Drawn): void;
  forget(key: string): void;
  /** Everything, when what was read may no longer be the reader's. */
  clear(): void;
  /** Another number after each `clear`: a page drawn before one isn't drawn again. */
  round(): number;
}

/** Hold one per signed-in person, and drop it with them. In memory only. */
export function createPageMemory(most = 30): PageMemory {
  const kept = new Map<string, Drawn>();
  let round = 0;
  return {
    ...createPageWaits(),
    read: (key) => kept.get(key) ?? null,
    keep(key, drawn) {
      kept.delete(key);
      kept.set(key, drawn);
      if (kept.size > most) kept.delete(kept.keys().next().value!);
    },
    forget: (key) => void kept.delete(key),
    clear() {
      kept.clear();
      round += 1;
    },
    round: () => round,
  };
}
