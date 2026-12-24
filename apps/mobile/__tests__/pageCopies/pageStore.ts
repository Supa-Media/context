import { memoryStore, type KeyValueStore } from "../../features/offline/memory";
import type { PageCopyStore } from "../../features/offline/pageCopyStore";

/** `store` with the page copies' checked write, whole in one step as an IndexedDB transaction is. */
export function pageStore(store: KeyValueStore = { ...memoryStore(), durable: true }): PageCopyStore {
  let step: Promise<unknown> = Promise.resolve();
  const whole = <T>(run: () => Promise<T>): Promise<T> => {
    const next = step.then(run, run);
    step = next.catch(() => {});
    return next;
  };
  return {
    ...store,
    set: (key, value) => whole(() => store.set(key, value)),
    remove: (key) => whole(() => store.remove(key)),
    setWhile: (key, value, guard, expected) =>
      whole(async () => {
        if ((await store.get(guard)) !== expected) return false;
        await store.set(key, value);
        return true;
      }),
  };
}
