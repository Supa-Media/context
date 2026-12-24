/** `node:timers/promises` for the box's own files, on the simulated clock (`clock.mjs`). */
export const setTimeout = (ms, value) => new Promise((resolve) => globalThis.setTimeout(() => resolve(value), ms));
