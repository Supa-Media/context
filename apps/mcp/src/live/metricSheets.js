/**
 * The sheets one ask for metric readings reads (`metricsRoute.js`): each read once, and side by side.
 *
 * Until 2026-12-24 an ask read its sheets one after another, each with four trips to the workspace object: find the
 * note, ask its version, find it again, read it. In production a 226-character sheet took 1.5 to 2.7 seconds that way
 * and a 3.3-million-character one 0.3 to 2.5, so the time was the trips, not the text: forty metrics took 7 to 39
 * seconds, as busy as the object was, where the app waits 8 (SUPA-320).
 *
 * Nothing here decides who may read a sheet. `sheetsTogether` asks only for paths `sees` passed, and
 * `orient/areaMetrics.js` `sheetAt` judges each path with `canSee` again before it asks this cache for anything.
 */

import { MAX_SHEET_BYTES } from "../sheets/csv.js";
import { keptSheetOf } from "../orient/areaMetrics.js";

/** Calls one ask has on their way to the workspace object at once. */
export const CALLS_AT_ONCE = 10;
/** Bytes of sheet text one ask reads at once: a sheet's bytes and its text are both in memory until it is parsed. */
export const BYTES_AT_ONCE = 6 * 1024 * 1024;
/**
 * Bytes of sheets one ask may hold parsed at once. An ask that names more works its metrics out one after another, as
 * every ask did before, so a workspace with many large sheets cannot fill the isolate's 128 MB.
 */
export const BYTES_TOGETHER = 32 * 1024 * 1024;

/**
 * One ask's sheets, each read once and held only until the last metric that names it is `done`, over `shared`. A sheet
 * is kept there with the columns it was read for, since another ask may name others. `chars` counts the text read,
 * and each sheet read is a `step`, numbered by `read`.
 */
export function askCache(shared, sheets, columns, step = () => {}, read = { n: 0 }) {
  const kept = (path) => (columns.has(path) ? `${path}\u0000${[...columns.get(path)].sort().join("\u0000")}` : path);
  let chars = 0;
  const left = new Map();
  for (const paths of sheets.values()) for (const path of paths) left.set(path, (left.get(path) ?? 0) + 1);
  const holding = new Map();
  const hold = (path, sheet) => {
    if (left.get(path) > 0) holding.set(path, sheet);
    return sheet;
  };
  return {
    held: (path) => holding.get(path),
    chars: () => chars,
    get: (path, etag) => {
      const sheet = shared.get(kept(path), etag);
      return sheet === undefined ? undefined : hold(path, sheet);
    },
    set: (path, etag, sheet, size) => {
      chars += size;
      step("sheet", { n: (read.n += 1), chars: size });
      hold(path, sheet);
      shared.set(kept(path), etag, sheet, size);
    },
    missing: (path) => hold(path, null),
    done: (note) => {
      for (const path of sheets.get(note) ?? []) {
        left.set(path, left.get(path) - 1);
        if (left.get(path) === 0) holding.delete(path);
      }
    },
  };
}

/**
 * Runs work while at most `calls` run and their sizes are at most `bytes` together. Work larger than `bytes` runs with
 * nothing else that has a size. Work that fits goes ahead of work still waiting for room.
 */
export function roomFor(calls, bytes) {
  let running = 0;
  let taken = 0;
  const waiting = [];
  const fits = (size) => running < calls && (taken === 0 || size === 0 || taken + size <= bytes);
  const take = (size) => {
    running += 1;
    taken += size;
  };
  const next = () => {
    for (let at = 0; at < waiting.length && running < calls; ) {
      if (!fits(waiting[at].size)) {
        at += 1;
        continue;
      }
      const [turn] = waiting.splice(at, 1);
      take(turn.size);
      turn.go();
    }
  };
  return async (size, work) => {
    if (fits(size)) take(size);
    else await new Promise((go) => waiting.push({ size, go }));
    try {
      return await work();
    } finally {
      running -= 1;
      taken -= size;
      next();
    }
  };
}

/** A sheet's size as its head says it: none for one that is not there, and the largest a sheet may be for no answer. */
const sizeOf = (head) => (head === null ? 0 : Number.isFinite(head?.size) && head.size >= 0 ? head.size : MAX_SHEET_BYTES);

/** `cache` with its reads shared while they are on their way, its heads asked once, and each read waiting for room. */
function sideBySide(cache, headOf, room) {
  const onTheWay = new Map();
  return {
    ...cache,
    headOf,
    room: (head, work) => room(sizeOf(head), work),
    once: (path, work) => {
      const already = onTheWay.get(path);
      if (already !== undefined) return already;
      const reading = work().finally(() => onTheWay.delete(path));
      onTheWay.set(path, reading);
      return reading;
    },
  };
}

/**
 * What an ask reads its sheets with: `view`, the store with every path this reader sees already found in one call;
 * `cache`, for `workMetric`; and `together`, whether the metrics may all be worked out at once. `sheets` and `columns`
 * are `metricInputs`'s, `sees` is the reader's own `canSee`, and `step` logs each sheet read.
 */
export async function sheetsTogether(store, shared, sheets, columns, sees, step) {
  const paths = [...new Set([...sheets.values()].flat())].filter(sees);
  let view = store;
  if (typeof store.oneRead === "function") {
    const found = store.oneRead(store);
    // A failed lookup is remembered by the view, so it would hide every metric: each sheet is then found on its own.
    view = await found.prime([...paths, ...[...sheets.keys()].map(keptSheetOf).filter(sees)]).then(() => found, () => store);
  }
  const room = roomFor(CALLS_AT_ONCE, BYTES_AT_ONCE);
  const heads = new Map();
  const headOf = (from, path) => {
    if (!heads.has(path)) heads.set(path, typeof from.head === "function" ? room(0, () => from.head(path)).catch(() => undefined) : Promise.resolve(undefined));
    return heads.get(path);
  };
  const sizes = await Promise.all(paths.map(async (path) => sizeOf(await headOf(view, path))));
  const together = sizes.reduce((sum, size) => sum + size, 0) <= BYTES_TOGETHER;
  const read = { n: 0 };
  const one = askCache(shared, sheets, columns, step, read);
  // A "right now" metric's kept readings are read whole, so never taken from a copy narrowed for another metric.
  const whole = askCache(shared, new Map(), new Map(), step, read);
  const cache = { ...sideBySide(one, headOf, room), whole: sideBySide(whole, headOf, room), chars: () => one.chars() + whole.chars() };
  return { view, cache, together };
}
