/**
 * Where mail that has not gone yet is kept: this device's store, or this tab's memory when the device is full.
 *
 * A browser holds about 5 MB for the whole app, and once it is full a message could not be written down. It was then
 * sent the slow way, with the words left in the box until the server answered, and a slow answer read as "didn't send"
 * (Dev, 2026-12-24). Held here instead, it is drawn, sent and looked for like any other. It ends with the tab, so a
 * message that can't go yet is refused rather than kept only here (`keepMail`).
 *
 * What is held belongs to one session, as every write here does (`epoch.ts`): a sign-out drops it.
 */

import { currentEpoch } from "./epoch";
import type { KeyValueStore } from "./memory";
import { openStore } from "./store";

const held = new Map<string, string>();
let heldIn = currentEpoch();
function here(): Map<string, string> {
  if (heldIn !== currentEpoch()) held.clear();
  heldIn = currentEpoch();
  return held;
}

/** Whether this is only in memory, because the device would not take it. */
export const onlyInMemory = (key: string): boolean => here().has(key);

export function openMailStore(store: KeyValueStore = openStore()): KeyValueStore {
  return {
    durable: store.durable,
    get: async (key) => here().get(key) ?? (await store.get(key)),
    set: async (key, value) => {
      const epoch = currentEpoch();
      try {
        await store.set(key, value);
        here().delete(key);
      } catch {
        // An older record of the same message must not outlive this one: after a reload it would say it was never tried.
        await store.remove(key);
        if (epoch === currentEpoch()) here().set(key, value);
      }
    },
    remove: async (key) => {
      here().delete(key);
      await store.remove(key);
    },
    keys: async () => [...new Set([...(await store.keys()), ...here().keys()])],
  };
}
