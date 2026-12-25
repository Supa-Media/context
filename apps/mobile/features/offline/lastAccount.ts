/** File waiting edits by account. */
import { memoryStore, type KeyValueStore } from "./memory";
import { placeKeys } from "../console/lastPlace";
import { ownedKeys } from "./keys";
import { mirrorSupported, openMirrorStore } from "./mirrorStore";
import { openStore } from "./store";

const KEY = "context.lc.last-account";

export type LastAccount =
  | { known: false }
  | { known: true; account: string | null };

let last: LastAccount | null = null;
let reading: Promise<LastAccount> | null = null;

const unsaid = (copies: boolean): LastAccount => (copies ? { known: false } : { known: true, account: null });
const anyCopy = (keys: readonly string[]) => ownedKeys(keys).length > 0 || placeKeys(keys).length > 0;

function store(): KeyValueStore {
  try {
    return openStore();
  } catch {
    return memoryStore();
  }
}

/** What is already known, without waiting; null while it is still being read. */
export function heldLastAccount(): LastAccount | null {
  if (last === null && typeof window !== "undefined") {
    try {
      const storage = (globalThis as { localStorage?: Storage }).localStorage;
      const raw = storage?.getItem(KEY) ?? null;
      if (raw !== null) last = { known: true, account: raw };
      // The desktop app keeps copies outside this storage, so there it has to be asked (`readLastAccount`).
      else if (storage !== undefined && !mirrorSupported()) last = unsaid(anyCopy(Object.keys(storage)));
    } catch {
      // Blocked storage keeps nothing between sessions either.
      last = { known: true, account: null };
    }
  }
  return last;
}

export function readLastAccount(): Promise<LastAccount> {
  const held = heldLastAccount();
  if (held !== null) return Promise.resolve(held);
  reading ??= (async (): Promise<LastAccount> => {
    try {
      const raw = await store().get(KEY);
      if (raw !== null) return (last ??= { known: true, account: raw });
      const roots = (await (await openMirrorStore())?.roots()) ?? [];
      return (last ??= unsaid(roots.length > 0 || anyCopy(await store().keys())));
    } catch {
      return (last ??= { known: false });
    }
  })();
  return reading;
}

/** Copies are here and a clean-up is owed: in no account's name, so whoever signs in next has it done first. No account id has a dot. */
const OWED = "clean.up.owed";

export function rememberOwed(): Promise<void> {
  return rememberAccount(OWED);
}

export async function rememberAccount(account: string): Promise<void> {
  if (last?.known === true && last.account === account) return;
  last = { known: true, account };
  await store().set(KEY, account).catch(() => {});
}

export async function rememberNobody(): Promise<void> {
  last = { known: true, account: null };
  await store().remove(KEY).catch(() => {});
}
