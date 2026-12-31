import { getDesktopBridge, offlineStoreOf } from "@context/desktop-bridge";
import { filedStore, parseFiled } from "./filed";
import { makeRoom } from "./makeRoom";
import { memoryStore, type KeyValueStore } from "./memory";
import { isKept, nativeCopy, type NativeCopy } from "./nativeCopy";

/**
 * The durable store — web.
 *
 * `localStorage`, which is the only synchronous, origin-scoped, survives-a-
 * reload store a browser gives without asking permission. IndexedDB is bigger
 * and asynchronous and would be the right answer for attachments; this holds
 * note text, drafts and a small queue, and a dependency-free 5MB bucket is the
 * proportionate tool.
 *
 * ## Why every call is wrapped
 *
 * `localStorage` is not a function that returns errors, it is a function that
 * **throws**, in three separate ways that all reach real people:
 *
 *  - Safari in Private Browsing used to throw `QuotaExceededError` on the
 *    first `setItem`, and some embedded webviews still do.
 *  - A browser configured to block site data throws on *access to the property
 *    itself* — reading `window.localStorage` is the throw, before any method
 *    is called. That is why the probe below touches it inside the `try`.
 *  - A full bucket throws `QuotaExceededError` on a write that would not fit,
 *    at any time, not only at startup.
 *
 * The first two are answered by the probe: a store that cannot be written at
 * startup is not used at all, and `memoryStore()` takes over with
 * `durable: false`, which the console then says out loud. The third cannot be
 * answered by a probe — it happens later — so `set` rejects and the caller
 * decides. **`set` deliberately does not swallow a failed write.** A cache
 * write that silently did nothing is a cache; a *queue* write that silently
 * did nothing is somebody's typing, gone, with the UI still claiming it is
 * safe. `outbox.ts` keeps the entry in memory either way and `copy.ts` has a
 * sentence for a queue that could not be written down.
 *
 * ## And `keys` does not swallow either, for a different reason
 *
 * A failed **listing** looks like a failed read and is not one. `get`'s callers
 * are reads, and "nothing" is an honest cache miss to every one of them.
 * `keys()` has no read callers at all: `forgetEverything`, `forgetWorkspace`,
 * `forgetDepartedContexts`, `sweep`, `forgetPlace`, `forgetAllMeetings` and the
 * verification `forget.ts` performs afterwards are every one of them a *clear*,
 * and an empty listing does not tell a clear "nothing cached", it tells it
 * **done**.
 *
 * Swallowing one therefore produced the failure `forget.ts` exists to prevent:
 * signing out with the listing broken removed nothing, re-listed nothing,
 * concluded that nothing was left, and answered `cleared` — with no warning,
 * over note bodies still sitting in this origin's `localStorage`. The probe
 * does not cover it: site data can be blocked, or the bucket filled, after a
 * probe that succeeded.
 *
 * ## Why the probe writes rather than feature-detects
 *
 * `typeof window.localStorage !== "undefined"` is true in every one of the
 * failure modes above. The only honest test of "can I write here" is a write.
 */

/** The key the probe writes and removes. Namespaced so it cannot collide. */
const PROBE_KEY = "context.lc.probe";

function canWrite(): boolean {
  try {
    // Property access included: a browser blocking site data throws here.
    const storage = window.localStorage;
    write(storage, PROBE_KEY, "1");
    storage.removeItem(PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Looking reads the whole store, and a store is opened often: one with nothing to drop is not read again at once. */
const LOOK_AGAIN_MS = 5_000;
let noRoomUntil = 0;

/**
 * Write, and in a full browser make room and write again. Full of saved copies,
 * it had no room for a meeting: Record took typed notes only, and a reload lost
 * the meeting (2026-12-31).
 */
function write(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch (full) {
    if (Date.now() < noRoomUntil) throw full;
    const copy = openCopy(storage);
    // Until the desktop app's own copy has been compared, it can hold newer words than the record here.
    const gone = makeRoom(
      storage,
      key.length + value.length,
      (each) => each !== key && (copy === null || copy.settled || !isKept(each)),
      [[key, value], ...(copy?.heldBack ?? [])],
    );
    if (gone.size === 0) {
      if (copy === null || copy.settled) noRoomUntil = Date.now() + LOOK_AGAIN_MS;
      throw full;
    }
    try {
      storage.setItem(key, value);
    } catch (still) {
      for (const [each, raw] of gone) {
        try {
          // Unless another tab has written it since: that one may hold typing.
          if (storage.getItem(each) === null) storage.setItem(each, raw);
        } catch {
          // It is a copy, and the room is another tab's now.
        }
      }
      throw still;
    }
    if (copy !== null) for (const each of gone.keys()) if (isKept(each)) copy.changed(each);
  }
}

/**
 * The one in-memory stand-in for this tab, when `localStorage` cannot be
 * written.
 *
 * One, not one per call: every caller opens its own store, and a fresh empty
 * map each time made every rebuilt collaboration controller start as if this
 * device had never seen the note. With a full `localStorage` that was every
 * rebuild, and each one replayed the editor's draft (2026-09-30). Shared, it
 * behaves like the storage it stands in for, for as long as the tab lives.
 */
let fallback: KeyValueStore | null = null;

// A fresh quota probe can succeed while this tab still holds unsent meeting
// journals. Expose them through the same account-filtered device view so both
// workspace recovery and an explicit sign-out can find them.
const meetingKey = (key: string) => parseFiled(key)?.key.startsWith("context.lc.meetings\u001f") === true;
const transient = new Set<string>();
async function tabMeeting(key: string) {
  if (!fallback || !meetingKey(key)) return null;
  const value = await fallback.get(key);
  if (value !== null) transient.add(key);
  return value;
}

/**
 * The desktop app's second copy of unsent typing (`nativeCopy.ts`), or `null`
 * in a browser and in a shell that keeps none. One for the life of the tab.
 *
 * Not for the saved console a shell can show from its own address: that is
 * another origin, signed out, with a `localStorage` that never held the queue,
 * and comparing the two would take the real one for something left behind.
 */
let copy: NativeCopy | null | undefined;

function openCopy(storage: Storage): NativeCopy | null {
  if (copy !== undefined) return copy;
  const app = window.location.protocol === "app:" ? null : offlineStoreOf(getDesktopBridge());
  return (copy = app === null ? null : nativeCopy(storage, app));
}

/** The browser's store, everybody's records in it. The app opens `openStore()`. */
function deviceStore(): KeyValueStore {
  if (typeof window === "undefined" || !canWrite()) return (fallback ??= memoryStore());

  const storage = window.localStorage;
  const copy = openCopy(storage);
  const changed = (key: string) => {
    if (copy !== null && isKept(key)) copy.changed(key);
  };
  return {
    durable: true,
    transient: key => transient.has(key),
    get: async (key) => {
      if (copy !== null && isKept(key)) await copy.ready();
      try {
        return storage.getItem(key) ?? copy?.heldBack.get(key) ?? tabMeeting(key);
      } catch {
        // A read that throws is a read that found nothing we can trust. The
        // caller's "nothing cached" branch is the honest one.
        return null;
      }
    },
    getOrThrow: async (key) => {
      if (copy !== null && isKept(key)) await copy.ready();
      return storage.getItem(key) ?? copy?.heldBack.get(key) ?? tabMeeting(key);
    },
    set: async (key, value) => {
      // Deliberately unguarded — see the file comment. A quota failure has to
      // reach the caller, because for the outbox it means "this is not written
      // down anywhere".
      write(storage, key, value);
      changed(key);
      transient.delete(key);
      if (meetingKey(key)) await fallback?.remove(key);
    },
    remove: async (key) => {
      transient.delete(key);
      if (meetingKey(key)) await fallback?.remove(key);
      try {
        storage.removeItem(key);
      } catch {
        // Nothing useful to do, and nothing at risk: a key that could not be
        // removed is stale data, which every reader here is already required
        // to tolerate.
      }
      changed(key);
    },
    // Deliberately unguarded too, and for a different reason than `set` —
    // see the file comment.
    keys: async () => {
      // What the app still holds after everything was removed is not gone, and
      // a clear has to be told so.
      await copy?.ready();
      const found: string[] = (await copy?.leftovers()) ?? [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key !== null) found.push(key);
      }
      if (fallback) found.push(...(await fallback.keys()).filter(meetingKey));
      return [...new Set(found)];
    },
  };
}

/** The store as the signed-in account sees it: its own waiting work, filed under it (`filed.ts`). */
export function openStore(): KeyValueStore {
  return filedStore(deviceStore());
}

/** The same store as one account sees it. Throws with no account: a record cannot be filed under nobody. */
export function openStoreAs(account: string | null): KeyValueStore {
  if (account === null) throw new Error("No account is signed in, so nothing can be filed under one.");
  return filedStore(deviceStore(), account);
}

/** The device's store with everybody's records in it, for the few places that must see every account's. */
export function openDeviceStore(): KeyValueStore {
  return deviceStore();
}
