/**
 * What one run of code on a workspace object looks up, looked up once (flag `mcp.orient-check-once`, SUPA-322;
 * `docs/decisions/gateway-protocol/check-in-reads-once.md`). A bot's check-in (`serveBotCheck.js`) asked for the same
 * note's row once per ask in it, and for the whole org chart once per part of the answer.
 *
 * It holds only while `run` is on the stack. `run` may not wait: nothing else runs on the object in between, so no
 * other call can change what was read, and nothing is kept for the next one. Code in `run` may not write what is read
 * through `once` (the rows, the position notes); `test/checkInReadsOnce.test.mjs` holds a check-in to that.
 */
const running = new WeakMap();

/** Runs `run`, which may not be async, with every `once` on this `sql` answered once. */
export function readingOnce(sql, run) {
  if (running.has(sql)) return run();
  running.set(sql, new Map());
  try {
    return run();
  } finally {
    running.delete(sql);
  }
}

/** Whether a `readingOnce` is running on this `sql`. */
export const isReadingOnce = (sql) => running.has(sql);

/** `read()`, or in a `readingOnce` what it answered for this `kind` and `key` before. The answer is shared: copy it before handing it out. */
export function once(sql, kind, key, read) {
  const kept = running.get(sql);
  if (kept === undefined) return read();
  const at = `${kind}\n${key}`;
  if (!kept.has(at)) kept.set(at, read());
  return kept.get(at);
}
