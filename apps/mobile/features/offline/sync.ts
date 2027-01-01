import { MAC_ASLEEP } from "../console/files/device/macAsleep";
import { rememberTried, sameNote } from "./lostSend";
import { folderOpWaits, isFolderOp } from "./outboxPaths";
import {
  drainUnits,
  find,
  findOp,
  freeUntitledPath,
  isUntitledCreate,
  markConflict,
  markFailed,
  markOpConflict,
  markOpFailed,
  markOpRejected,
  markRejected,
  opsOf,
  rebaseOp,
  retargetCreate,
  settle,
  settleOp,
  type OpKind,
  type Outbox,
  type PendingOp,
  type PendingWrite,
} from "./outbox";
import type { ConflictCheck, FileError } from "../console/files/types";
import { isBlankNewNote } from "./blankNewNote";
import { isUntouchedLink, LINKED_UNTOUCHED_MS } from "./linkedCreate";

/**
 * Emptying the queue into the bucket.
 *
 * The write itself is injected, so this module contains no Convex, no React and
 * no network — which is what lets the cases that only ever happen in production
 * be ordinary tests: an etag that moved while the phone was in a pocket, a
 * bucket that answers with a failure halfway through, a queue reloaded from
 * disk after the app was killed.
 *
 * ## Why it is sequential, and why it stops early
 *
 * Each entry is one round trip against **the customer's** bucket, on their
 * request quota. Firing forty in parallel to be quick with somebody else's
 * resources is not a trade this product gets to make. Sequential also makes the outcome
 * explicable: the report reads in the order things were typed.
 *
 * A transient failure stops the whole drain rather than continuing down the
 * list. The overwhelmingly likely cause is that the connection went away again
 * mid-drain, and marching on turns one failure into a whole queue of entries
 * carrying failure counts for a problem none of them had.
 *
 * ## What it will not do
 *
 * It never sends a `conflicted` or `rejected` entry, never rewrites `baseEtag`,
 * and never calls `write` without whatever `expectedEtag` the entry was typed
 * against. Those three together are the reason a drain cannot silently
 * overwrite somebody: every write it makes is the same conflict-checked write
 * the online Save button makes, with the same server-side check, degrading to
 * `read-compare` on exactly the buckets it degrades on when you are online.
 */

/**
 * How many times a transient failure may be retried before it is parked.
 *
 * Counted per entry across *reconnections*, not within one drain — a drain
 * stops at the first transient failure, so reaching this takes six separate
 * occasions on which the app believed it was online and the bucket disagreed.
 * At that point "it will go through next time" has stopped being true, and
 * saying so beats a queue that retries silently forever against somebody's
 * paid-for request quota.
 */
export const MAX_ATTEMPTS = 6;

/** What one attempted write did. Returned rather than thrown, so it is data. */
export type WriteOutcome =
  | { kind: "written"; etag: string; conflictCheck: ConflictCheck }
  /** The note moved on. `currentEtag` absent means it was deleted. */
  | { kind: "conflict"; currentEtag?: string; message: string }
  /** A link's new note was already made by an earlier send of this press (`linkedCreate.ts`). */
  | { kind: "repeated" }
  /** A link's new note could not be settled now. Kept and sent again, however many times it takes. */
  | { kind: "later"; message: string }
  /** Refused for a reason retrying will not change. */
  | { kind: "rejected"; code: string; message: string }
  /** Something went wrong that might not next time. */
  | { kind: "failed"; message: string };

/**
 * Failure codes worth trying again, and the reason this is an allowlist.
 *
 * The other direction — "these codes are permanent, everything else retries" —
 * fails in the expensive direction: a code this file has not heard of (a new
 * one, a permission refusal, a workspace that was revoked) would be retried on
 * every reconnection forever, against a customer's bucket, for a request that
 * was never going to succeed. Unknown therefore means *parked and reported*,
 * which a person can undo with one press, rather than *retried and silent*,
 * which nobody can see.
 */
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  // "Your bucket did not complete that request." — the control plane's own
  // wrapper for an adapter throw.
  "STORAGE_FAILED",
  // `toFileError`'s fallback. A dropped socket unwraps to this.
  "UNKNOWN",
  "NOT_AUTHENTICATED",
  // This person has had every grant the hour allows. Nothing was sent.
  "RATE_LIMITED",
  // The workspace has had every save this minute allows. Nothing was written.
  "WRITE_BUDGET_EXCEEDED",
  // The Mac that keeps the workspace is asleep or offline.
  MAC_ASLEEP,
  // Somebody else is mid-CAS on privacy.md. Genuinely a "try again".
  "PRIVACY_MANIFEST_BUSY",
]);

/**
 * Turn what `writeNote` threw into an outcome.
 *
 * Takes the already-unwrapped `FileError` from `browser.ts`'s `toFileError`
 * rather than the raw throw, so there is exactly one place in the app that
 * decides what a thrown thing is allowed to say on somebody's screen — and this
 * is not a second one.
 */
/**
 * What one queued rename, move, archive, delete or new folder did.
 *
 * The failure halves are `WriteOutcome`'s, classified by the same allowlist,
 * because an op meets the same bucket with the same failure modes. `etag` is
 * the note's version where the op left it — a move's new path — which the
 * next op on that note is sent against.
 */
export type OpOutcome =
  | { kind: "done"; etag?: string; to?: string }
  | Exclude<WriteOutcome, { kind: "written" | "repeated" | "later" }>;

export function classifyOpFailure(error: FileError): OpOutcome {
  const outcome = classifyWriteFailure(error);
  // An op never answers a link's codes, nor `written`; the narrowing is for the compiler.
  if (outcome.kind === "written" || outcome.kind === "repeated") return { kind: "done" };
  return outcome.kind === "later" ? { kind: "failed", message: outcome.message } : outcome;
}

export function classifyWriteFailure(error: FileError): WriteOutcome {
  if (error.code === "CONFLICT") {
    return { kind: "conflict", currentEtag: error.currentEtag, message: error.message };
  }
  if (error.code === "LINKED_REPEAT") return { kind: "repeated" };
  if (error.code === "LINKED_RETRY") return { kind: "later", message: error.message };
  // The note moved away from this name while the edit waited (a queued folder
  // move): parked as a conflict with no current version, like a note deleted
  // meanwhile, so the edit is kept for the person to place, never retried
  // against a name that can no longer take it.
  if (error.code === "MOVED") {
    return { kind: "conflict", message: error.message };
  }
  if (TRANSIENT_CODES.has(error.code)) {
    return { kind: "failed", message: error.message };
  }
  return { kind: "rejected", code: error.code, message: error.message };
}

export interface DrainDeps {
  write: (write: PendingWrite) => Promise<WriteOutcome>;
  /**
   * What is stored at a path now, or `null` when nothing this person can read
   * is. Lets a new note whose generated name is taken move to the next one;
   * without it, the refusal is parked for a person. Rejects when unknown.
   */
  stored?: (path: string) => Promise<{ text: string; etag: string } | null>;
  /** Leave writes owned by another persistence protocol queued. */
  shouldWrite?: (write: PendingWrite) => boolean;
  /**
   * Asked before every request: is the account this queue is filed under still
   * the one signed in? `false` stops the pass with everything left as it was,
   * and no attempt counted against anything.
   */
  maySend?: () => boolean;
  /**
   * Sends one op. Optional so a caller that has only edits to send — a test of
   * the edit half — need not invent one; without it ops are left exactly as
   * they are, never dropped.
   */
  op?: (op: PendingOp) => Promise<OpOutcome>;
  /**
   * The note at a path now, read with the person's ordinary access; `null` when there is none for them. A throw means
   * it cannot be told yet. Asked only after a link's press answers `repeated`.
   */
  read?: (path: string) => Promise<{ text: string; etag: string } | null>;
  /** Called after each op the bucket accepted, so the device's copy can follow it. */
  onOpDone?: (done: OpSent) => void;
  now: () => number;
  /**
   * Called after each entry that reached the server successfully, so the cache
   * and any open editor can move onto the etag the bucket now holds. A drain
   * that left the editor on a stale etag would make the person's *next* save a
   * conflict against their own write.
   */
  onWritten?: (result: { path: string; etag: string; conflictCheck: ConflictCheck }) => void;
}

/** One write that reached the bucket. */
export interface Sent {
  path: string;
  /** The etag the bucket now holds for it. */
  etag: string;
  conflictCheck: ConflictCheck;
  /**
   * The entry's `updatedAt` at the moment it was sent.
   *
   * Here because a drain is asynchronous and a person keeps typing through it.
   * A caller reconciling the result against the live queue needs to know
   * *which version* went, or it drops an edit made mid-drain.
   */
  sentUpdatedAt: number;
  /**
   * The version the write was checked against. A caller reconciling with the
   * live queue moves an op queued mid-drain onto what this write produced —
   * but only an op asked about the same version, which this is how to tell.
   */
  sentBaseEtag: string | null;
  /** What was written. */
  text?: string;
}

/** One op that reached the bucket. */
export interface OpSent {
  id: string;
  kind: OpKind;
  path: string;
  /** For a move: where the note is now. */
  to?: string;
  /** For a delete: the trash key it went to, when the server said — what Restore takes it back from. */
  trash?: string;
  /** The note's version where the op left it, when the server said. */
  etag?: string;
  /** The op's `updatedAt` when it went — see `Sent.sentUpdatedAt`. */
  sentUpdatedAt: number;
}

export interface DrainReport {
  sent: Sent[];
  conflicted: string[];
  rejected: string[];
  /** New notes that took the next free name. The other lists use the new one. */
  moved: { from: string; to: string }[];
  /** A link's presses that left the queue with nothing sent or saved (a repeat, or too old to send). */
  dropped?: { writes: { path: string; sentUpdatedAt: number }[]; ops: string[] };
  /** Ops, by id. Separate from the edits, whose lists are paths. */
  ops: { done: OpSent[]; conflicted: string[]; rejected: string[] };
  /** Stopped before the end because a write failed in a way that may recover. */
  stoppedEarly: boolean;
}

export const EMPTY_REPORT: DrainReport = {
  sent: [],
  conflicted: [],
  rejected: [],
  moved: [],
  ops: { done: [], conflicted: [], rejected: [] },
  stoppedEarly: false,
};

const EXHAUSTED_MESSAGE =
  "This has failed to reach your bucket several times. It is still here — try it again, or open the note and copy what you need.";

/** How many taken names one drain steps a new note past before parking it. */
const NAMES_TRIED = 20;

/**
 * Send a queued write. A new note nobody named is never put to a person when
 * its name is taken: it takes the next free one, as it does online. Unless
 * what is stored there is this very note, from a send whose answer was lost.
 */
async function sendWrite(
  outbox: Outbox,
  first: PendingWrite,
  deps: DrainDeps,
): Promise<{ outbox: Outbox; write: PendingWrite; outcome: WriteOutcome | null }> {
  let current = outbox;
  let write = first;
  for (let tries = 0; ; tries += 1) {
    const outcome = await deps.write(write);
    // The account changed mid-request: stop, with nothing counted and nothing more asked.
    if (outcome.kind !== "written" && deps.maySend?.() === false) return { outbox: current, write, outcome: null };
    if (outcome.kind !== "conflict" || write.pressedAt !== undefined || !isUntitledCreate(write) || deps.stored === undefined) {
      return { outbox: current, write, outcome };
    }
    let found: { text: string; etag: string } | null;
    try {
      found = await deps.stored(write.path);
    } catch {
      return { outbox: current, write, outcome: { kind: "failed", message: outcome.message } };
    }
    if (deps.maySend?.() === false) return { outbox: current, write, outcome: null };
    if (found !== null && sameNote(found.text, write.text)) {
      return { outbox: current, write, outcome: { kind: "written", etag: found.etag, conflictCheck: "read-compare" } };
    }
    const stored = found;
    if (stored !== null && write.tried?.some((text) => sameNote(stored.text, text))) {
      // Our own earlier words, with more typed since: an ordinary edit of it.
      write = { ...write, baseEtag: stored.etag, state: "pending", tried: undefined };
      current = { ...current, writes: current.writes.map((one) => (one.path === write.path ? write : one)) };
      continue;
    }
    if (tries >= NAMES_TRIED) return { outbox: current, write, outcome };
    const to = freeUntitledPath(current, write.path);
    current = retargetCreate(current, write.path, to);
    write = find(current, to)!;
  }
}

export async function drainOutbox(
  outbox: Outbox,
  deps: DrainDeps,
): Promise<{ outbox: Outbox; report: DrainReport }> {
  let current = outbox;
  const sent: DrainReport["sent"] = [];
  const conflicted: string[] = [];
  const rejected: string[] = [];
  const ops: DrainReport["ops"] = { done: [], conflicted: [], rejected: [] };
  const moved: DrainReport["moved"] = [];
  let stoppedEarly = false;
  const dropped = { writes: [] as { path: string; sentUpdatedAt: number }[], ops: [] as string[] };
  /** A link's press leaves with nothing saved; `withOp` takes what was waiting behind it too. */
  const drop = (write: PendingWrite, withOp: PendingOp | undefined) => {
    current = settle(current, write.path);
    dropped.writes.push({ path: write.path, sentUpdatedAt: write.updatedAt });
    if (withOp === undefined) return;
    current = settleOp(current, withOp.id);
    dropped.ops.push(withOp.id);
  };

  /*
    Snapshotted before the loop: `current` is replaced on every step, and
    re-deriving the list each time would re-read entries this drain has already
    settled. Anything queued *during* the drain waits for the next one, which
    is the honest ordering — it was typed after we started sending.

    One note at a time (`drainUnits`): its edit, then whatever was asked of it.
    A note whose edit is parked or refused has its op held back with it — a
    rename sent past a parked edit would carry the bucket's text under the new
    name and leave the person's text parked at a path that no longer exists.
    Held back is not charged: nothing reached the bucket.
  */
  units: for (const unit of drainUnits(outbox)) {
    if (deps.maySend?.() === false) {
      stoppedEarly = true;
      break;
    }
    let held = false;
    let write = unit.write;
    if (write !== undefined) {
      if (deps.shouldWrite !== undefined && !deps.shouldWrite(write)) continue;
      // A new note nobody wrote in is not sent; leaving it drops it (`blankNewNote.ts`).
      if (write.baseEtag === null && isBlankNewNote(write.path, write.text)) continue;
      // A new note parked for its name before it could move is sent again.
      const parkedName = write.state === "conflicted" && isUntitledCreate(write) && deps.stored !== undefined;
      if (write.state !== "pending" && !parkedName) {
        held = true;
      } else {
        let sending = write;
        // Checked before every send of a link's press: an old one is dropped if untouched, else it is an ordinary save.
        if (write.pressedAt !== undefined && deps.now() - write.queuedAt >= LINKED_UNTOUCHED_MS) {
          if (isUntouchedLink(write.path, write.text)) {
            drop(write, unit.op);
            continue;
          }
          const { pressedAt: _old, ...ordinary } = write;
          sending = ordinary;
        }
        const asked: string = sending.path;
        const step = await sendWrite(current, sending, deps);
        current = step.outbox;
        write = step.write;
        const outcome = step.outcome;
        if (write.path !== asked) moved.push({ from: asked, to: write.path });
        if (outcome === null) {
          stoppedEarly = true;
          break;
        }

        if (outcome.kind === "written") {
          current = settle(current, write.path);
          sent.push({
            path: write.path,
            etag: outcome.etag,
            conflictCheck: outcome.conflictCheck,
            sentUpdatedAt: write.updatedAt,
            sentBaseEtag: write.baseEtag,
            text: write.text,
          });
          deps.onWritten?.({
            path: write.path,
            etag: outcome.etag,
            conflictCheck: outcome.conflictCheck,
          });
          /*
            The op on this note follows the version this edit produced — if it
            was asked about the version the edit was typed on (or had none yet,
            because the edit is the note's create). An op asked about some
            other version keeps it, and is refused or not on its own merits.
          */
          const op = unit.op === undefined ? undefined : findOp(current, unit.op.id);
          if (op !== undefined && (op.baseEtag === null || op.baseEtag === write.baseEtag)) {
            current = rebaseOp(current, op.id, outcome.etag);
          }
        } else if (outcome.kind === "repeated") {
          // The note was made by an earlier send. What is there now decides what is left to do.
          let there: { text: string; etag: string } | null;
          try {
            there = deps.read === undefined ? null : await deps.read(write.path);
          } catch {
            current = markFailed(current, write.path, "Waiting to check that note.");
            held = true;
            continue;
          }
          if (deps.maySend?.() === false) {
            stoppedEarly = true;
            break;
          }
          if (!isUntouchedLink(write.path, write.text) && there?.text !== write.text) {
            // Typed words the note does not hold are kept, and offered as any conflict is.
            current = markConflict(current, write.path, {
              currentEtag: there?.etag,
              message: "A file already exists at that path. Reload to see it.",
              now: deps.now(),
            });
            conflicted.push(write.path);
            held = true;
          } else {
            const op = unit.op === undefined ? undefined : findOp(current, unit.op.id);
            // A rename or delete behind it goes only to the untouched note, at the version just read.
            const acts = op !== undefined && there !== null && there.text === write.text;
            drop(write, acts ? undefined : op);
            if (op !== undefined && there !== null && acts) current = rebaseOp(current, op.id, there.etag);
          }
        } else if (outcome.kind === "later") {
          // Not counted towards giving up; the note's queued op is held back in this pass.
          const at = write.path;
          current = { ...current, writes: current.writes.map((one) => (one.path === at ? { ...one, lastError: outcome.message } : one)) };
          held = true;
        } else if (outcome.kind === "conflict") {
          current = markConflict(current, write.path, {
            currentEtag: outcome.currentEtag,
            message: outcome.message,
            now: deps.now(),
          });
          conflicted.push(write.path);
          // Deliberately keeps going. A conflict is about *this note*, and the
          // other forty in the queue have nothing to do with it — stopping here
          // would hold back writes that would have gone through.
          held = true;
        } else if (outcome.kind === "rejected") {
          current = markRejected(current, write.path, {
            code: outcome.code,
            message: outcome.message,
            now: deps.now(),
          });
          rejected.push(write.path);
          held = true;
        } else {
          // Transient. One more attempt spent; park it if that was the last one.
          // The two branches are exclusive because both `markFailed` and
          // `markRejected` count the attempt, and running them in sequence would
          // charge this one write twice.
          if (write.attempts + 1 >= MAX_ATTEMPTS) {
            current = markRejected(current, write.path, {
              code: "RETRIES_EXHAUSTED",
              message: EXHAUSTED_MESSAGE,
              now: deps.now(),
            });
            rejected.push(write.path);
          } else {
            current = markFailed(current, write.path, outcome.message);
            if (write.baseEtag === null) {
              current = {
                ...current,
                writes: current.writes.map((one) => (one.path === write!.path ? { ...one, tried: rememberTried(one.tried, write!.text) } : one)),
              };
            }
          }
          // Stops either way: whatever this write ran into is almost certainly
          // still happening to the entries behind it.
          stoppedEarly = true;
          break units;
        }
      }
    }

    if (unit.op === undefined || held || deps.op === undefined) continue;
    const op = findOp(current, unit.op.id);
    if (op === undefined || op.state !== "pending") continue;

    // A folder's move or removal waits, uncharged, for everything queued inside it (`outboxPaths.ts`).
    if (isFolderOp(op)) {
      if (folderOpWaits(current, op)) continue;
    } else if (op.kind !== "folder" && op.baseEtag === null) {
      /*
        Waiting on a version this queue has yet to produce. If something ahead
        of it still can — an edit on this note, a rename landing on it — it
        waits, uncharged. If nothing can, it never will, and it says so rather
        than sitting in the queue forever or, worse, being sent unconditionally.
      */
      if (!canStillSupply(current, op)) {
        current = markOpRejected(current, op.id, {
          code: "NOTHING_TO_ACT_ON",
          message: ORPHANED_MESSAGE,
          now: deps.now(),
        });
        ops.rejected.push(op.id);
      }
      continue;
    }

    if (deps.maySend?.() === false) {
      stoppedEarly = true;
      break;
    }
    const outcome = await deps.op(op);
    if (outcome.kind !== "done" && deps.maySend?.() === false) {
      stoppedEarly = true;
      break;
    }
    if (outcome.kind === "done") {
      current = settleOp(current, op.id);
      const done: OpSent = {
        id: op.id,
        kind: op.kind,
        path: op.path,
        ...(op.to === undefined ? {} : { to: op.to }),
        ...(op.kind === "trash" && outcome.to !== undefined ? { trash: outcome.to } : {}),
        ...(outcome.etag === undefined ? {} : { etag: outcome.etag }),
        sentUpdatedAt: op.updatedAt,
      };
      ops.done.push(done);
      deps.onOpDone?.(done);
      /*
        A rename of this rename, queued behind it while it was in flight, has
        been waiting for exactly this: the note's version at its new name.
      */
      if (op.kind === "move" && op.to !== undefined && outcome.etag !== undefined) {
        const next = opsOf(current).find((one) => one.path === op.to && one.baseEtag === null);
        if (next !== undefined) current = rebaseOp(current, next.id, outcome.etag);
      }
      continue;
    }
    if (outcome.kind === "conflict") {
      current = markOpConflict(current, op.id, {
        currentEtag: outcome.currentEtag,
        message: outcome.message,
        now: deps.now(),
      });
      ops.conflicted.push(op.id);
      continue;
    }
    if (outcome.kind === "rejected") {
      current = markOpRejected(current, op.id, {
        code: outcome.code,
        message: outcome.message,
        now: deps.now(),
      });
      ops.rejected.push(op.id);
      continue;
    }
    if (op.attempts + 1 >= MAX_ATTEMPTS) {
      current = markOpRejected(current, op.id, {
        code: "RETRIES_EXHAUSTED",
        message: EXHAUSTED_MESSAGE,
        now: deps.now(),
      });
      ops.rejected.push(op.id);
    } else {
      current = markOpFailed(current, op.id, outcome.message);
    }
    stoppedEarly = true;
    break;
  }

  const left = dropped.writes.length === 0 ? {} : { dropped };
  return { outbox: current, report: { sent, conflicted, rejected, moved, ops, stoppedEarly, ...left } };
}

const ORPHANED_MESSAGE =
  "What this was waiting on was taken back, so there is nothing left for it to act on. Discard it.";

/**
 * Whether anything still in the queue can give a versionless op its version:
 * an edit of the same note (its create, typically), or a rename landing on it.
 */
function canStillSupply(outbox: Outbox, op: PendingOp): boolean {
  if (outbox.writes.some((write) => write.path === op.path)) return true;
  return opsOf(outbox).some((other) => other.id !== op.id && other.kind === "move" && other.to === op.path);
}
