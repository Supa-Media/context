/**
 * One bounded queue shared by a folder open's reads (SUPA-528, SUPA-430 piece 7).
 *
 * A folder page fires several reads at once — its own level listing, the
 * front notes above it (`readFronts`), the about's words, and the read-ahead
 * preloads beside it (Projects, Areas, bot folders, metric sheets). Without a
 * queue every one started immediately, overlapping duplicates from two callers
 * and piling requests into one workspace object. This queue is the single
 * place three things happen:
 *
 * - **Deduplication.** One job per key while it is in flight. A caller that
 *   asks for the same read at the same or an older change epoch joins the
 *   running job instead of starting another. A caller at a newer epoch starts
 *   a new job; a queued older job is dropped (never sent) and its live waiters
 *   move across to the newer job, while a running older job finishes for its
 *   own callers and is no longer joined.
 * - **Fairness.** The folder being opened (`page`) goes before read-ahead
 *   (`readAhead`); a waiter for the same key raises its priority. A read-ahead
 *   job that has waited `agingMs` is treated as a page job, so a stream of
 *   page opens cannot starve preloads.
 * - **Cancellation.** A waiter that aborts leaves its job. A queued job whose
 *   last waiter left is dropped and never started. A running job whose last
 *   waiter left has its signal aborted, and its slot stays counted until the
 *   task settles, so an abandoned request still in flight can never let the
 *   queue exceed its limit. Its waiter gets `ReadCancelled`; other waiters
 *   keep the shared answer. `cancelAll` drops queued jobs and releases waiters
 *   when a session is forgotten (`forgetPageCache`).
 *
 * Off by default behind the `app.folder-read-queue` flag: when disabled `run`
 * calls the task at once, exactly as before. `app.folder-read-queue` in
 * `packages/shared/src/texShared/flags.cjs` is the rollback switch; turn it off
 * if rows are missing or a read starves.
 */

export type FolderReadPriority = "page" | "readAhead";

export interface FolderReadOptions {
  /** Default `"page"`: the folder being opened goes before read-ahead preloads. */
  readonly priority?: FolderReadPriority;
  /** The source's change epoch the read observes; a newer epoch supersedes an older job. */
  readonly epoch?: number;
  readonly signal?: AbortSignal;
}

/** A read that was cancelled before it could answer. Nothing was dropped from a drawn page for it. */
export class ReadCancelled extends Error {
  constructor(message = "folder read cancelled") {
    super(message);
    this.name = "ReadCancelled";
  }
}

export function isReadCancelled(error: unknown): boolean {
  return error instanceof ReadCancelled || (typeof error === "object" && error !== null && (error as { name?: string }).name === "ReadCancelled");
}

/** How many folder reads may be in flight at once across page and read-ahead work. */
export const FOLDER_READ_LIMIT = 2;
/** A read-ahead job that waited this long is served as a page job, so it cannot starve. */
export const FOLDER_READ_AGING_MS = 1_000;

const PAGE = 0;
const READ_AHEAD = 1;

export interface FolderReadQueueOptions {
  enabled?: boolean;
  limit?: number;
  agingMs?: number;
  now?: () => number;
}

export interface FolderReadQueueStats {
  readonly enabled: boolean;
  readonly limit: number;
  readonly started: number;
  readonly completed: number;
  readonly failed: number;
  readonly deduped: number;
  readonly cancelled: number;
  readonly promoted: number;
  readonly peak: number;
  readonly maxQueued: number;
  readonly active: number;
  readonly queued: number;
}

interface Waiter {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface Job {
  readonly key: string;
  priority: number;
  readonly epoch: number;
  readonly seq: number;
  readonly enqueuedAt: number;
  readonly task: (signal: AbortSignal) => Promise<unknown>;
  readonly controller: AbortController;
  readonly waiters: Set<Waiter>;
  state: "queued" | "running" | "abandoned" | "settled";
}

/** Queues that are enabled now, so forgetting a session can drop their queued reads. */
const activeQueues = new Set<FolderReadQueue>();

export class FolderReadQueue {
  private readonly enabled: boolean;
  private readonly limit: number;
  private readonly agingMs: number;
  private readonly now: () => number;
  private readonly jobs = new Map<string, Job>();
  private readonly running = new Set<Job>();
  private readonly waiting: Job[] = [];
  private active = 0;
  private seq = 0;
  private counters = { started: 0, completed: 0, failed: 0, deduped: 0, cancelled: 0, promoted: 0, peak: 0, maxQueued: 0 };

  constructor(options: FolderReadQueueOptions = {}) {
    this.enabled = options.enabled === true;
    this.limit = Math.max(1, Math.floor(options.limit ?? FOLDER_READ_LIMIT));
    this.agingMs = Math.max(0, options.agingMs ?? FOLDER_READ_AGING_MS);
    this.now = options.now ?? (() => Date.now());
    if (this.enabled) activeQueues.add(this);
  }

  /** Run `task` under `key`: joined, bounded, priority-ordered and cancellable when enabled; direct when off. */
  run<T>(key: string, options: FolderReadOptions | undefined, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!this.enabled) return task(options?.signal ?? new AbortController().signal);
    if (options?.signal?.aborted === true) return Promise.reject(new ReadCancelled());
    activeQueues.add(this);
    const priority = options?.priority === "readAhead" ? READ_AHEAD : PAGE;
    const epoch = options?.epoch ?? 0;
    const existing = this.jobs.get(key);
    if (existing !== undefined && existing.state !== "settled" && existing.epoch >= epoch) {
      if (priority < existing.priority) {
        existing.priority = priority;
        this.counters.promoted += 1;
      }
      this.counters.deduped += 1;
      return this.wait(existing, options?.signal) as Promise<T>;
    }
    // A queued older job is replaced by the newer epoch's job; waiters that never cancelled move across to it
    // instead of being rejected as ReadCancelled, so a live read is not lost as if its caller had cancelled.
    const superseded = existing !== undefined && existing.state === "queued" ? existing : undefined;
    if (existing !== undefined && superseded === undefined && this.jobs.get(key) === existing) {
      this.jobs.delete(key);
    }
    const job: Job = {
      key,
      priority,
      epoch,
      seq: (this.seq += 1),
      enqueuedAt: this.now(),
      task,
      controller: new AbortController(),
      waiters: new Set(),
      state: "queued",
    };
    this.jobs.set(key, job);
    this.waiting.push(job);
    if (this.waiting.length > this.counters.maxQueued) this.counters.maxQueued = this.waiting.length;
    const answer = this.wait(job, options?.signal);
    if (superseded !== undefined) this.supersede(superseded, job);
    this.pump();
    return answer as Promise<T>;
  }

  /** Drop every queued job and release every waiter, as when a session's cache is forgotten. */
  cancelAll(): void {
    for (const job of this.waiting.slice()) this.drop(job);
    for (const job of [...this.running]) {
      if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
      for (const waiter of [...job.waiters]) {
        job.waiters.delete(waiter);
        this.detachWaiter(waiter);
        this.counters.cancelled += 1;
        waiter.reject(new ReadCancelled());
      }
      this.abandon(job);
    }
    this.jobs.clear();
  }

  stats(): FolderReadQueueStats {
    return { enabled: this.enabled, limit: this.limit, ...this.counters, active: this.active, queued: this.waiting.length };
  }

  resetStats(): void {
    this.counters = { started: 0, completed: 0, failed: 0, deduped: 0, cancelled: 0, promoted: 0, peak: 0, maxQueued: 0 };
  }

  /** Local copy in this module only: `private` is compile-time. */
  private wait(job: Job, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, ...(signal === undefined ? {} : { signal }) };
      this.addWaiter(job, waiter);
    });
  }

  private addWaiter(job: Job, waiter: Waiter): void {
    job.waiters.add(waiter);
    if (waiter.signal === undefined) return;
    const onAbort = () => {
      if (!job.waiters.delete(waiter)) return;
      this.counters.cancelled += 1;
      this.detachWaiter(waiter);
      waiter.reject(new ReadCancelled());
      if (job.state === "queued" && job.waiters.size === 0) this.drop(job);
      else if (job.state === "running" && job.waiters.size === 0) this.abandon(job);
    };
    waiter.onAbort = onAbort;
    if (waiter.signal.aborted) {
      onAbort();
      return;
    }
    waiter.signal.addEventListener("abort", onAbort, { once: true });
  }

  private detachWaiter(waiter: Waiter): void {
    if (waiter.signal !== undefined && waiter.onAbort !== undefined) waiter.signal.removeEventListener("abort", waiter.onAbort);
    waiter.onAbort = undefined;
  }

  /** Move a superseded queued job's live waiters onto the newer job for the same key; aborting waiters still cancel. */
  private supersede(older: Job, newer: Job): void {
    if (older.state !== "queued") return;
    older.state = "settled";
    const at = this.waiting.indexOf(older);
    if (at !== -1) this.waiting.splice(at, 1);
    const waiters = [...older.waiters];
    older.waiters.clear();
    let moved = 0;
    for (const waiter of waiters) {
      this.detachWaiter(waiter);
      if (waiter.signal?.aborted === true) {
        this.counters.cancelled += 1;
        waiter.reject(new ReadCancelled());
        continue;
      }
      this.addWaiter(newer, waiter);
      moved += 1;
    }
    if (moved > 0 && older.priority < newer.priority) {
      newer.priority = older.priority;
      this.counters.promoted += 1;
    }
  }

  private drop(job: Job): void {
    if (job.state !== "queued") return;
    job.state = "settled";
    const at = this.waiting.indexOf(job);
    if (at !== -1) this.waiting.splice(at, 1);
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
    if (job.waiters.size > 0) this.counters.cancelled += 1;
    for (const waiter of [...job.waiters]) {
      job.waiters.delete(waiter);
      this.detachWaiter(waiter);
      waiter.reject(new ReadCancelled());
    }
  }

  /**
   * Tell a running job's task to stop when its last waiter left. The task may
   * still be waiting on a request that cannot be aborted yet, so it keeps its
   * slot until it actually settles (`settle` releases it then).
   */
  private abandon(job: Job): void {
    if (job.state !== "running") return;
    job.state = "abandoned";
    job.controller.abort();
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
  }

  private pump(): void {
    while (this.active < this.limit && this.waiting.length > 0) {
      const at = this.pick();
      const job = this.waiting.splice(at, 1)[0]!;
      if (job.state !== "queued") continue;
      job.state = "running";
      this.active += 1;
      this.running.add(job);
      this.counters.started += 1;
      if (this.active > this.counters.peak) this.counters.peak = this.active;
      let running: Promise<unknown>;
      try {
        running = Promise.resolve(job.task(job.controller.signal));
      } catch (error) {
        running = Promise.reject(error);
      }
      running.then(
        (value) => this.settle(job, true, value),
        (error) => this.settle(job, false, error),
      );
    }
  }

  private pick(): number {
    const now = this.now();
    let best = 0;
    for (let at = 1; at < this.waiting.length; at += 1) {
      if (this.before(this.waiting[at]!, this.waiting[best]!, now)) best = at;
    }
    return best;
  }

  private effective(job: Job, now: number): number {
    return now - job.enqueuedAt >= this.agingMs ? PAGE : job.priority;
  }

  private before(a: Job, b: Job, now: number): boolean {
    const pa = this.effective(a, now);
    const pb = this.effective(b, now);
    if (pa !== pb) return pa < pb;
    return a.seq < b.seq;
  }

  private settle(job: Job, ok: boolean, value: unknown): void {
    if (job.state !== "running" && job.state !== "abandoned") return;
    const abandoned = job.state === "abandoned";
    this.active = Math.max(0, this.active - 1);
    this.running.delete(job);
    job.state = "settled";
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
    if (!abandoned) {
      if (ok) this.counters.completed += 1;
      else this.counters.failed += 1;
      for (const waiter of [...job.waiters]) {
        job.waiters.delete(waiter);
        this.detachWaiter(waiter);
        if (ok) waiter.resolve(value);
        else waiter.reject(value);
      }
    }
    this.pump();
  }
}

export function createFolderReadQueue(options: FolderReadQueueOptions = {}): FolderReadQueue {
  return new FolderReadQueue(options);
}

/** A disabled queue for sources with no scheduling (demo, old surface, tests of the old behavior). */
export function passiveFolderReadQueue(): FolderReadQueue {
  return new FolderReadQueue({ enabled: false });
}

/** Drop queued reads and release waiters for a forgotten session (`forgetPageCache`). */
export function cancelQueuedFolderReads(): void {
  for (const queue of [...activeQueues]) queue.cancelAll();
  activeQueues.clear();
}
