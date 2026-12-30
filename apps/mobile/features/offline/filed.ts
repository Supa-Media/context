/** File waiting edits by account. */
import { currentAccount, homeOf } from "./account";
import { isOwnTyping, parseKey, type ParsedKey } from "./keys";
import type { KeyValueStore } from "./memory";
import { counts, parseOutbox, type OutboxCounts } from "./outbox";
import { cleanUpOwed, isSavedCopy } from "./savedCopies";

const SEP = "\u001f";
const PREFIX = `context.lc.own${SEP}v1${SEP}`;
const MEETINGS = `context.lc.meetings${SEP}`;
/** The feedback queue and its sign-in mark (`feedback/queue.ts`, `feedback/queueSession.ts`): each report is its writer's. */
const FEEDBACK = "context.feedback.queue.v1";
const NOBODY = "nobody.known";

/** Is this one of the records that is filed by account? */
export function isFiledKind(key: string): boolean {
  if (key.startsWith(MEETINGS)) return true;
  if (key === FEEDBACK || key.startsWith(`${FEEDBACK}.`)) return true;
  const parsed = parseKey(key);
  return parsed !== null && isOwnTyping(parsed.kind);
}

export function filedKey(account: string | null, key: string): string {
  return `${PREFIX}${account ?? NOBODY}${SEP}${key}`;
}

export function parseFiled(key: string): { account: string | null; key: string } | null {
  if (!key.startsWith(PREFIX)) return isFiledKind(key) ? { account: null, key } : null;
  const rest = key.slice(PREFIX.length);
  const cut = rest.indexOf(SEP);
  if (cut <= 0) return null;
  const account = rest.slice(0, cut);
  return { account: account === NOBODY ? null : account, key: rest.slice(cut + 1) };
}

/** What a view adds to a store, for the few places that need more than one account's records. */
export interface Filed {
  /** The account this view files under, or null while none is known. */
  account(): string | null;
  /** The device's key for one of this view's keys. */
  deviceKey(key: string): string;
  /** The whole store, everybody's records under their device keys. For counting, clearing and what edits need. */
  device: KeyValueStore;
}

/**
 * One account's view of the device. While a clean-up is owed it has no saved
 * copies in it and takes no new ones, except in the view a clear works on (`everyCopy`).
 */
export function filedStore(device: KeyValueStore, opened: string | null = currentAccount(), whole = false): KeyValueStore {
  let mine = opened;
  const account = () => homeOf((mine ??= currentAccount()));
  const deviceKey = (key: string) => (isFiledKind(key) ? filedKey(account(), key) : key);
  const hidden = (key: string) => !whole && cleanUpOwed() && !isFiledKind(key) && isSavedCopy(key);
  return {
    durable: device.durable,
    transient: key => device.transient?.(deviceKey(key)) === true,
    get: async (key) => {
      const value = await device.get(deviceKey(key));
      return hidden(key) ? null : value;
    },
    getOrThrow: async (key) => {
      const value = await (device.getOrThrow ?? device.get)(deviceKey(key));
      return hidden(key) ? null : value;
    },
    set: async (key, value) => {
      if (!hidden(key)) await device.set(deviceKey(key), value);
    },
    remove: (key) => device.remove(deviceKey(key)),
    keys: async () => {
      const own = account();
      const shown: string[] = [];
      for (const key of await device.keys()) {
        const filed = parseFiled(key);
        if (filed === null) {
          if (!key.startsWith(PREFIX) && !hidden(key)) shown.push(key);
        } else if (own !== null && filed.account === own) shown.push(filed.key);
      }
      return shown;
    },
    filed: { account, deviceKey, device },
  };
}

/** Everybody's records, for a store that is a view; the store itself when it is not. */
export function deviceOf(store: KeyValueStore): KeyValueStore {
  return store.filed?.device ?? store;
}

/** The same account's view with every saved copy in it, for a clear and its check. */
export function everyCopy(store: KeyValueStore): KeyValueStore {
  return store.filed === undefined ? store : filedStore(store.filed.device, store.filed.account(), true);
}

export function maySend(store: KeyValueStore): boolean {
  if (store.filed === undefined) return true;
  const account = store.filed.account();
  return account !== null && account === currentAccount();
}

/** Every filed record on the device, whoever made it. */
export async function everyonesRecords(
  store: KeyValueStore,
): Promise<{ deviceKey: string; account: string | null; key: string; parsed: ParsedKey | null }[]> {
  const device = deviceOf(store);
  const found = [];
  for (const deviceKey of await device.keys()) {
    const filed = parseFiled(deviceKey);
    if (filed !== null) found.push({ deviceKey, ...filed, parsed: parseKey(filed.key) });
  }
  return found;
}

/** Does a live-sync record hold anything not yet sent? One that does not is only a saved copy. */
export function liveRecordWaits(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const row = JSON.parse(raw) as { pending?: unknown; recovery?: unknown } | null;
    if (row === null || typeof row !== "object") return false;
    return (Array.isArray(row.pending) && row.pending.length > 0) || (row.recovery !== undefined && row.recovery !== null);
  } catch {
    return true;
  }
}

/** What waits with no account on record in one workspace: its queue, and each note with a draft or live typing the queue does not hold. */
export async function unfiledCounts(store: KeyValueStore, workspaceId: string): Promise<OutboxCounts> {
  const total: OutboxCounts = { pending: 0, conflicted: 0, rejected: 0 };
  if (store.filed === undefined) return total;
  const device = deviceOf(store);
  const queued = new Set<string>();
  const typed = new Set<string>();
  for (const { deviceKey, account, parsed } of await everyonesRecords(store)) {
    if (account !== null || parsed === null || parsed.workspaceId !== workspaceId) continue;
    if (parsed.kind === "outbox") {
      const box = parseOutbox(await device.get(deviceKey), workspaceId);
      const some = counts(box);
      total.pending += some.pending + some.conflicted + some.rejected;
      for (const write of box.writes) queued.add(write.path);
    } else if (parsed.kind === "draft" || (parsed.kind === "collaboration" && liveRecordWaits(await device.get(deviceKey)))) {
      typed.add(parsed.path.split("::superseded::")[0]!);
    }
  }
  for (const path of typed) if (!queued.has(path)) total.pending += 1;
  return total;
}

/**
 * Clear what is only a copy, and keep everything anybody has waiting. Live-sync
 * records with nothing left to send go too, whoever they belong to.
 */
export async function clearSavedRecords(store: KeyValueStore, isCopy: (key: string) => boolean): Promise<void> {
  const device = deviceOf(store);
  for (const key of await device.keys()) {
    const filed = parseFiled(key);
    if (filed === null) {
      if (isCopy(key)) await device.remove(key);
    } else if (parseKey(filed.key)?.kind === "collaboration" && !liveRecordWaits(await device.get(key))) {
      await device.remove(key);
    }
  }
}
