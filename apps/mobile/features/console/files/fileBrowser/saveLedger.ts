/**
 * What this device has written, per note, so its own saves are never taken
 * for somebody else's.
 *
 * Two answers arrive out of order with the write that caused them, and both
 * used to lose a person's words (Jhon's editor state-machine audit,
 * 2026-11-30):
 *
 *  - **A read that left before a save landed.** Reopening a note while its
 *    save is in flight reads the version the save is replacing. Opened as the
 *    note's current text, it was then written back over the newer edit by
 *    the next autosave, with no conflict shown. The read's etag is the save's
 *    base, so the ledger can say "this device has since written this, at
 *    that etag" and the open shows the newer text instead (`newestFrom`).
 *  - **A save we stopped waiting for.** A write that times out on our side may
 *    still land. The retry, sent against the old etag, is refused, and the
 *    refusal read as "someone else wrote this note" when the someone was this
 *    device. The ledger keeps what timed out (`gaveUp`) so a refusal can be
 *    checked against it before it reaches the person.
 *
 * **Only writes that landed after the read or write being judged left.**
 * An etag is not a version number: a bucket's is a hash of the bytes, so a
 * note whose text comes back to what it was (an undo, a rename put back) is
 * at an etag it has had before, and "this device wrote on top of that etag"
 * may be about a version long gone. A write that landed before the read left
 * is in the read already; only one landing after it can be missing from it.
 * So every question carries `since`, a `tick()` taken when the read or write
 * left, and older landings are not part of the answer.
 *
 * Pure and keyed by path. Bounded, because it only has to outlive a round
 * trip: a few writes per note, and nothing kept past `KEEP_MS`.
 */

/** One write this device made and saw land: `base` became `etag`, holding `text`. */
export interface LandedWrite {
  base: string | null;
  etag: string;
  text: string;
  at: number;
  /** `tick()` when it landed. */
  seq: number;
}

/** One write this device stopped waiting for: it may or may not have landed. */
export interface AbandonedWrite {
  base: string | null;
  text: string;
  at: number;
}

/** Writes per note kept. A chain longer than this is older than any read in the air. */
const PER_NOTE = 8;
/** Ten minutes: far longer than any read or write is waited on. */
const KEEP_MS = 10 * 60_000;

export interface SaveLedger {
  /** Now, on the ledger's own clock: taken as a read or write leaves. */
  tick(): number;
  /** A write of `text` against `base` landed at `etag`. */
  landed(path: string, write: { base: string | null; etag: string; text: string }): void;
  /**
   * The newest version this device wrote on top of `etag`, following its own
   * writes that landed after `since`, or null when there is none.
   */
  newestFrom(path: string, etag: string, since: number): { text: string; etag: string } | null;
  /** A write of `text` against `base` was given up on; it may still land. */
  gaveUp(path: string, write: { base: string | null; text: string }): void;
  /** The write given up on against `base`, if there is one. */
  abandoned(path: string, base: string | null): AbandonedWrite | null;
  /** That write is accounted for: it landed, or a later one replaced it. */
  settleAbandoned(path: string): void;
}

export function createSaveLedger(now: () => number = Date.now): SaveLedger {
  const landed = new Map<string, LandedWrite[]>();
  const abandoned = new Map<string, AbandonedWrite>();

  let clock = 0;

  const fresh = (at: number) => now() - at <= KEEP_MS;

  return {
    tick() {
      clock += 1;
      return clock;
    },
    landed(path, write) {
      const kept = (landed.get(path) ?? []).filter((entry) => fresh(entry.at) && entry.base !== write.base);
      clock += 1;
      kept.push({ ...write, at: now(), seq: clock });
      landed.set(path, kept.slice(-PER_NOTE));
    },
    newestFrom(path, etag, since) {
      const writes = (landed.get(path) ?? []).filter((entry) => fresh(entry.at) && entry.seq > since);
      let found: LandedWrite | undefined;
      let at = etag;
      // At most one step per kept write, so a cycle cannot hold this.
      for (let step = 0; step < writes.length; step += 1) {
        const next = writes.find((entry) => entry.base === at);
        if (next === undefined) break;
        found = next;
        at = next.etag;
      }
      return found === undefined ? null : { text: found.text, etag: found.etag };
    },
    gaveUp(path, write) {
      abandoned.set(path, { ...write, at: now() });
    },
    abandoned(path, base) {
      const entry = abandoned.get(path);
      if (entry === undefined || !fresh(entry.at) || entry.base !== base) return null;
      return entry;
    },
    settleAbandoned(path) {
      abandoned.delete(path);
    },
  };
}

/**
 * Reads of notes, each stamped with when it left, so the open can ask the
 * ledger what this device wrote on top of the version a read saw.
 *
 * A read that left before this device's own save of the note landed is the
 * version that save replaced. Opened as the note's text, it was written back
 * over the person's newer edit by the next autosave (Jhon's audit,
 * 2026-11-30, bug 1). So `newest` answers with what this device wrote on top
 * of it since the read left, at the etag that write landed with. A save still
 * out when the read lands is `useSaving`'s to settle (`afterLanding`).
 */
export interface LedgerReads<T extends { path: string; text: string; etag: string; encrypted?: boolean }> {
  /** Start a read, stamped. A read asked for ahead of the press goes through here too. */
  read(start: () => Promise<T>): Promise<T>;
  /** What `reading` answered, moved onto this device's newer write when there is one. */
  newest(reading: Promise<T>, value: T): T;
}

export function createLedgerReads<T extends { path: string; text: string; etag: string; encrypted?: boolean }>(
  ledger: SaveLedger,
): LedgerReads<T> {
  const left = new WeakMap<Promise<T>, number>();
  return {
    read(start) {
      const at = ledger.tick();
      const reading = start();
      left.set(reading, at);
      return reading;
    },
    newest(reading, value) {
      if (value.encrypted === true) return value;
      // A read with no stamp is judged as the oldest: only a write this device
      // made after the ledger began can be newer than it, which is still true.
      const ours = ledger.newestFrom(value.path, value.etag, left.get(reading) ?? 0);
      return ours === null ? value : { ...value, text: ours.text, etag: ours.etag };
    },
  };
}
