/**
 * Where mail that has not gone yet is kept: this device's store, or this tab's memory when the device is full.
 *
 * A browser holds about 5 MB for the whole app, and once it is full a message could not be written down. It was then
 * sent the slow way, with the words left in the box until the server answered, and a slow answer read as "didn't send"
 * (Dev, 2026-12-24). Held here instead, it is drawn, sent and looked for like any other. It ends with the tab, so a
 * message that can't go yet is refused rather than kept only here (`keepMail`).
 *
 * What is held is filed by account like everything else that waits (`filed.ts`), and an
 * ordinary sign-out drops the person's own (`clearEverything` removes through this store).
 */

import { currentTypingEpoch } from "./epoch";
import { filedStore } from "./filed";
import type { KeyValueStore } from "./memory";
import { openStore } from "./store";

const held = new Map<string, string>();

/** Whether this is only in memory, because the device would not take it. */
export const onlyInMemory = (key: string, store: KeyValueStore): boolean => held.has(store.filed?.deviceKey(key) ?? key);

function withMemory(store: KeyValueStore): KeyValueStore {
  return {
    durable: store.durable,
    get: async (key) => held.get(key) ?? (await store.get(key)),
    set: async (key, value) => {
      const epoch = currentTypingEpoch();
      try {
        await store.set(key, value);
        held.delete(key);
      } catch {
        // An older record of the same message must not outlive this one: after a reload it would say it was never tried.
        await store.remove(key);
        if (epoch === currentTypingEpoch()) held.set(key, value);
      }
    },
    remove: async (key) => {
      held.delete(key);
      await store.remove(key);
    },
    keys: async () => [...new Set([...(await store.keys()), ...held.keys()])],
  };
}

export function openMailStore(store: KeyValueStore = openStore()): KeyValueStore {
  return store.filed === undefined ? withMemory(store) : filedStore(withMemory(store.filed.device), store.filed.account());
}
