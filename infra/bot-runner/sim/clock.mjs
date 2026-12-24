/**
 * The simulator's clock: hours of a bot's day run in seconds, and the same seed always gives the same day.
 *
 * The runner's own code is not changed to run here. `installGlobals` puts this clock behind `Date`, the timers,
 * `Math.random` and `crypto`, and `run` jumps from one due timer to the next once everything the last one started has
 * settled. Nothing waits on real time, a network or a real process.
 *
 * Every piece of simulated code runs in a scope (`runIn`): a container, a process in it, or one life of a Durable
 * Object. Ending a scope drops its timers, which is how a crash stops code that is part way through.
 */
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { createHash } from "node:crypto";

const real = {
  Date: globalThis.Date,
  setImmediate: globalThis.setImmediate,
  env: process.env,
  kill: process.kill.bind(process),
};
const scopes = new AsyncLocalStorage();
/** Polls of a second or less inside a box sleep until something in the box changes, or this long. */
const POLL_MAX_MS = 15_000;
/** Turns of Node's own loop given to promises and in-memory streams after each timer. */
const SETTLE_TURNS = 4;

/** One running thing that can be ended: `env` is what `process.env` reads as inside it. */
export class Scope {
  constructor({ parent = null, env = null, box = null } = {}) {
    this.parent = parent;
    this.env = env ?? parent?.env ?? null;
    this.box = box ?? parent?.box ?? null;
    this.ended = false;
  }

  get alive() {
    return !this.ended && (this.parent === null || this.parent.alive);
  }

  end() {
    this.ended = true;
  }
}

export const currentScope = () => scopes.getStore() ?? null;
export const runIn = (scope, work) => scopes.run(scope, work);

/** A small seeded generator (mulberry32). */
export function seeded(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    between: (low, high) => low + next() * (high - low),
    whole: (low, high) => Math.floor(low + next() * (high - low + 1)),
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

/** The generator a name always gives, so what is drawn for it never depends on what was drawn before. */
export function luckOf(name) {
  let hash = 2166136261;
  for (const letter of name) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  return seeded(hash);
}

export class Clock {
  #heap = [];
  #order = 0;
  #polls = new Set();

  constructor(start) {
    this.now = start;
  }

  #push(entry) {
    const heap = this.#heap;
    let i = heap.push(entry) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (before(heap[up], entry)) break;
      heap[i] = heap[up];
      i = up;
    }
    heap[i] = entry;
  }

  #pop() {
    const heap = this.#heap;
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child += 1;
        if (before(last, heap[child])) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    return top;
  }

  /** Calls `work` at `at`, in the scope that asked and only while that scope lives. */
  at(at, work) {
    const entry = { at: Math.ceil(Math.max(this.now, at)), order: (this.#order += 1), work: AsyncResource.bind(work), scope: currentScope(), live: true };
    this.#push(entry);
    return entry;
  }

  after(ms, work) {
    return this.at(this.now + Math.max(0, Number(ms) || 0), work);
  }

  cancel(entry) {
    if (entry) entry.live = false;
  }

  sleep(ms) {
    return new Promise((resolve) => this.after(ms, resolve));
  }

  /** A polling loop's short sleep: over at the first change to its box after `ms`, so an idle hour costs little. */
  poll(ms, work, box) {
    const entry = this.after(POLL_MAX_MS, () => {
      this.#polls.delete(poll);
      work();
    });
    const poll = { entry, box, earliest: this.now + ms, work };
    this.#polls.add(poll);
    return {
      get live() {
        return poll.entry.live;
      },
      set live(value) {
        poll.entry.live = value;
      },
    };
  }

  /** Something in `box` changed: its polling loops look again at their next turn. */
  touch(box) {
    for (const poll of this.#polls) {
      if (poll.box !== box) continue;
      this.#polls.delete(poll);
      if (!poll.entry.live) continue;
      poll.entry.live = false;
      const { scope } = poll.entry;
      poll.entry = scope ? runIn(scope, () => this.at(poll.earliest, poll.work)) : this.at(poll.earliest, poll.work);
    }
  }

  /** Runs every timer due up to `until`, letting each one's promises settle before the next. */
  async run(until) {
    for (;;) {
      await settle();
      while (this.#heap.length > 0 && !(this.#heap[0].live && (this.#heap[0].scope?.alive ?? true))) this.#pop();
      if (this.#heap.length === 0 || this.#heap[0].at > until) break;
      const entry = this.#pop();
      this.now = Math.max(this.now, entry.at);
      entry.live = false;
      entry.work();
    }
    this.now = Math.max(this.now, until);
  }
}

const before = (a, b) => a.at < b.at || (a.at === b.at && a.order < b.order);

async function settle() {
  for (let i = 0; i < SETTLE_TURNS; i += 1) await new Promise((resolve) => real.setImmediate(resolve));
}

/** Milliseconds of real time, for the run's own stopwatch. */
export const stopwatch = () => Number(process.hrtime.bigint() / 1_000_000n);

/** What a scoped process sees as its environment; outside every scope, this process's own. */
function scopedEnv() {
  const at = () => currentScope()?.env ?? real.env;
  return new Proxy({}, {
    get: (_target, key) => at()[key],
    has: (_target, key) => key in at(),
    set: (_target, key, value) => {
      at()[key] = value;
      return true;
    },
    deleteProperty: (_target, key) => delete at()[key],
    ownKeys: () => Reflect.ownKeys(at()),
    getOwnPropertyDescriptor: (_target, key) => (key in at() ? { value: at()[key], writable: true, enumerable: true, configurable: true } : undefined),
  });
}

let active = null;
let killer = () => false;

/** Who answers a kill sent to a simulated process: `kill(pid)` is true when the process was one of ours. */
export const onKill = (kill) => (killer = kill);

/** Points the globals at `clock` and `random` for the next day. They are replaced once and stay replaced. */
export function installGlobals(clock, random) {
  const first = active === null;
  active = { clock, random };
  if (!first) return;
  globalThis.Date = class extends real.Date {
    constructor(...args) {
      if (args.length === 0) super(active.clock.now);
      else super(...args);
    }
    static now() {
      return active.clock.now;
    }
  };
  globalThis.setTimeout = (work, ms = 0, ...args) => {
    const run = () => work(...args);
    const box = currentScope()?.box;
    const entry = box && ms > 0 && ms <= 1000 ? active.clock.poll(ms, run, box) : active.clock.after(ms, run);
    return handle(entry);
  };
  globalThis.setInterval = (work, ms = 0, ...args) => {
    const timer = handle(null);
    const again = () => {
      timer.entry = active.clock.after(Math.max(1, ms), () => {
        again();
        work(...args);
      });
    };
    again();
    return timer;
  };
  globalThis.clearTimeout = globalThis.clearInterval = (timer) => {
    if (timer?.entry) timer.entry.live = false;
  };
  AbortSignal.timeout = (ms) => {
    const controller = new AbortController();
    active.clock.after(ms, () => controller.abort(new DOMException("The operation timed out", "TimeoutError")));
    return controller.signal;
  };
  Math.random = () => active.random.next();
  const hex = (length) => Array.from({ length }, () => Math.floor(active.random.next() * 16).toString(16)).join("");
  crypto.randomUUID = () => `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
  // The real one answers from a thread pool, whenever it likes; this one answers now, with the same bytes.
  crypto.subtle.digest = async (algorithm, bytes) => {
    const name = (typeof algorithm === "string" ? algorithm : algorithm.name).replace("-", "").toLowerCase();
    const out = createHash(name).update(new Uint8Array(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength)).digest();
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
  };
  process.env = scopedEnv();
  process.kill = (pid, signal) => (killer(Math.abs(pid), signal) ? true : real.kill(pid, signal));
  process.setMaxListeners(0);
}

const handle = (entry) => ({ entry, unref() { return this; }, ref() { return this; }, hasRef: () => true });

export const activeClock = () => active.clock;
