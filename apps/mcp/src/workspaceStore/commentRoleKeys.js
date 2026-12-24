/**
 * How a comment that asks a position (`@role:pos-3`, `commentRoles.js`) is keyed: its item is held by `role:pos-3`, never
 * by whoever holds the position, and its obligation is kept under `role:<comment thread>`, so one thread is one ask.
 */

const HOLDER = /^role:[a-z0-9][a-z0-9-]{0,63}$/;
const ASK = /^role:([a-z0-9]{4,12})$/;

/** Whether an item's holder is a position rather than a person or a bot. */
export const isRole = (who) => typeof who === "string" && HOLDER.test(who);
export const roleWho = (id) => `role:${id}`;
/** The obligation's thread key for a comment thread, and back; null for a key that is no position's comment ask. */
export const roleAskKey = (thread) => `role:${thread}`;
export const roleThreadOf = (key) => ASK.exec(String(key ?? ""))?.[1] ?? null;
