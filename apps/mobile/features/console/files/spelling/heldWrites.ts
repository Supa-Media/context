import { AccessRefusal } from "../../../access/objectAccess";

/**
 * Changes to the account's spelling settings made while it can't be reached, kept in order until it can: a word added
 * on a train is still sent. In memory only, as they always were; closing the app drops them. One for each person signed
 * in, so nobody's change is ever sent as another's.
 */
export interface SpellingWrite {
  op: string;
  args: Record<string, unknown>;
}
type Run = (op: string, args: Record<string, unknown>) => Promise<unknown>;

/** Refusals that say nothing about the change itself. */
const LATER = new Set(["not_served", "timeout", "not_carried"]);
const waits = (error: unknown) => !(error instanceof AccessRefusal) || LATER.has(error.code);

export function heldWrites() {
  let held: SpellingWrite[] = [];
  let sending: Promise<boolean> | null = null;

  const drain = async (run: Run) => {
    let landed = false;
    while (held.length > 0) {
      const next = held[0]!;
      try {
        await run(next.op, next.args);
        landed = true;
      } catch (error) {
        if (waits(error)) return landed;
      }
      if (held[0] === next) held = held.slice(1);
    }
    return landed;
  };

  return {
    /** Send what waits, oldest first; true when any landed, so a newer answer from the account is on its way. */
    send(run: Run): Promise<boolean> {
      sending ??= drain(run).finally(() => {
        sending = null;
      });
      return sending;
    },
    add(write: SpellingWrite, run: Run): Promise<unknown> {
      held = [...held, write];
      return sending === null ? this.send(run) : sending.then(() => this.send(run));
    },
    waiting: () => held.length,
  };
}
