import type { Outbox } from "./outbox";
import type { DrainReport } from "./sync";

/**
 * One sender per queue (SUPA-445).
 *
 * The console drains the open context's queue and `drainAll` drains the rest,
 * split by which context is open. That is not known while the context list is
 * loading, and it moves on a switch, so both could send one queue: the second
 * send of a new note found it already there and parked a conflict. Here a pass
 * claims its queue before reading or sending it, whichever drain it is.
 *
 * In memory and per app instance. Two tabs on one device are not covered.
 */

/** What one pass did: the queue it started from, what it left, and what went. */
export interface QueuePass {
  from: Outbox;
  next: Outbox;
  report: DrainReport;
}

type Listener = (pass: QueuePass | undefined) => void;

const claimed = new Set<string>();
const listeners = new Map<string, Set<Listener>>();

/**
 * Take a queue for one pass. `null` while another pass has it: send nothing.
 *
 * `release({ tell: true })` is for a pass that holds no live copy of the queue,
 * so the console that does can fold the result in and send what is left.
 */
export function claimQueue(
  workspaceId: string,
): null | ((done?: { tell: true; pass?: QueuePass }) => void) {
  if (claimed.has(workspaceId)) return null;
  claimed.add(workspaceId);
  return (done) => {
    claimed.delete(workspaceId);
    if (done === undefined) return;
    for (const listener of [...(listeners.get(workspaceId) ?? [])]) listener(done.pass);
  };
}

/** Hear when a pass that told somebody lets this queue go. Returns the way to stop. */
export function onQueueReleased(workspaceId: string, listener: Listener): () => void {
  const set = listeners.get(workspaceId) ?? new Set<Listener>();
  listeners.set(workspaceId, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(workspaceId) === set) listeners.delete(workspaceId);
  };
}
