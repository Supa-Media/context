/**
 * Room for sheets in this isolate's memory, shared by every ask for metric readings it is serving
 * (`live/metricsRoute.js`). An isolate has 128 MB for everything it does, and one ask's sheets take about three times
 * their size in it (the bytes, the text and the rows): three asks of a large workspace at once took 85 MB in Node
 * (Torvalds, 2026-12-24: the limit must count every request's sheets together).
 *
 * An ask takes room once, for all its sheets, before it reads any, and gives it back when it ends. It never holds some
 * while it waits for more, so two asks can't wait on each other. With no room it waits its turn: it is slower, never
 * refused. An ask larger than all the room has it alone.
 *
 * Each waiting ask looks again on a timer of its own: a promise another request settles may never wake it in a
 * Worker. A request Cloudflare ends never runs its `finally`, so room nobody has touched for `LEFT_AFTER_MS` is free.
 */

/** Bytes of sheets every ask in this isolate may hold together: about 70 MB of memory. */
export const SHEET_ROOM_BYTES = 24 * 1024 * 1024;
/** Room whose ask has shown no sign of life for this long is taken back. Each sheet that arrives is a sign. */
export const LEFT_AFTER_MS = 30_000;
/** How often a waiting ask looks again. */
const LOOK_AGAIN_MS = 25;
/** A waiting ask that has not looked for this long is gone. */
const GONE_AFTER_MS = 2_000;
/** Once an ask has waited this long, a later one that would fit no longer goes ahead of it. */
const PATIENCE_MS = 1_000;

export function sheetRoom({ limit = SHEET_ROOM_BYTES, now = Date.now, pause = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  const held = new Set();
  const waiting = new Set();

  const taken = () => {
    let bytes = 0;
    for (const lease of held) {
      if (now() - lease.seen > LEFT_AFTER_MS) held.delete(lease);
      else bytes += lease.bytes;
    }
    return bytes;
  };
  const fits = (bytes) => {
    const used = taken();
    return used === 0 || used + bytes <= limit;
  };
  /** Whether an ask that came before `mine` has waited long enough that nothing may pass it. */
  const behindAnother = (mine) => {
    for (const other of waiting) {
      if (other === mine) return false;
      if (now() - other.seen > GONE_AFTER_MS) waiting.delete(other);
      else if (now() - other.since > PATIENCE_MS) return true;
    }
    return false;
  };

  return {
    /** Bytes held now. */
    taken,
    /** Room for `bytes`, once there is some: `{waited, touch, release}`, `waited` in ms. */
    async take(bytes) {
      const since = now();
      // Nothing to hold, so nothing to wait for.
      if (!(bytes > 0)) return { waited: 0, touch() {}, release() {} };
      const mine = { since, seen: since };
      waiting.add(mine);
      try {
        while (behindAnother(mine) || !fits(bytes)) {
          await pause(LOOK_AGAIN_MS);
          mine.seen = now();
          // Dropped as gone after a long stall, and back: it takes its turn again.
          waiting.add(mine);
        }
        const lease = { bytes, seen: now() };
        held.add(lease);
        let ended = false;
        return {
          waited: now() - since,
          touch: () => {
            lease.seen = now();
            // Taken back during a long silence, and still at work: it counts again.
            if (!ended) held.add(lease);
          },
          release: () => {
            ended = true;
            held.delete(lease);
          },
        };
      } finally {
        waiting.delete(mine);
      }
    },
  };
}

/** The one every ask in this isolate shares. */
export const isolateSheetRoom = sheetRoom();
