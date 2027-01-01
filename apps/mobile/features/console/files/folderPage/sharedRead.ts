import { ReadCancelled } from "../folderReadQueue";

export interface ReadingEntry {
  promise: Promise<unknown>;
  readonly epoch: number;
  readonly order: number;
  readonly controller: AbortController;
  active: number;
  settled: boolean;
}

/** Wait for `entry`, aborting the shared read only when its last caller has gone. */
export function waitFor<T>(entry: ReadingEntry, signal?: AbortSignal, onAbandon?: () => void): Promise<T> {
  if (signal?.aborted === true) {
    if (entry.active === 0 && !entry.settled) {
      entry.controller.abort();
      onAbandon?.();
    }
    return Promise.reject(new ReadCancelled());
  }
  return new Promise<T>((resolve, reject) => {
    entry.active += 1;
    let done = false;
    const onAbort = () => {
      if (done) return;
      done = true;
      entry.active = Math.max(0, entry.active - 1);
      if (signal !== undefined) signal.removeEventListener("abort", onAbort);
      if (entry.active === 0 && !entry.settled) {
        entry.controller.abort();
        // A read with no callers left is no longer joinable, even while its abandoned request stays pending.
        onAbandon?.();
      }
      reject(new ReadCancelled());
    };
    const finish = () => {
      if (done) return;
      done = true;
      entry.active = Math.max(0, entry.active - 1);
      if (signal !== undefined) signal.removeEventListener("abort", onAbort);
    };
    if (signal !== undefined) signal.addEventListener("abort", onAbort, { once: true });
    (entry.promise as Promise<T>).then(
      (value) => {
        if (done) return;
        finish();
        resolve(value);
      },
      (error) => {
        if (done) return;
        finish();
        reject(error);
      },
    );
  });
}
