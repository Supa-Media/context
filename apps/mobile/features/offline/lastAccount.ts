/** File waiting edits by account. */
import { memoryStore, type KeyValueStore } from "./memory";
import { placeKeys } from "../console/lastPlace";
import { ownedKeys } from "./keys";
import { mirrorSupported, openMirrorStore } from "./mirrorStore";
import { setCleanUpOwed } from "./savedCopies";
import { openStore } from "./store";
import { hasPageCopies } from "./pageCopies";

const KEY = "context.lc.last-account";

export type LastAccount =
  /** `unread`: the record could not be read at this start, so what it says is not known and it is left as it is. */
  | { known: false; unread?: true }
  | { known: true; account: string | null };

let last: LastAccount | null = null;
let reading: Promise<LastAccount> | null = null;

/** Copies are here and a clean-up is owed: in no account's name, so whoever signs in next has it done first. No account id has a dot. */
const OWED = "clean.up.owed";

/** The one place `last` is set, so what is shown on this device always goes by it. */
function settle(next: LastAccount): LastAccount {
  last = next;
  setCleanUpOwed(next.known ? next.account === OWED : next.unread === true);
  return next;
}

const unsaid = (copies: boolean): LastAccount => (copies ? { known: false } : { known: true, account: null });
const anyCopy = (keys: readonly string[]) => ownedKeys(keys).length > 0 || placeKeys(keys).length > 0;

/** Whether a browser here may hold opened-page copies in IndexedDB, which cannot be read synchronously. */
const pageCopiesPossible = () => {
  try {
    return typeof (globalThis as { indexedDB?: unknown }).indexedDB !== "undefined";
  } catch {
    return false;
  }
};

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
      if (raw !== null) settle({ known: true, account: raw });
      // The desktop app and a browser's opened pages keep copies outside this storage, so there they are asked async
      // (`readLastAccount`).
      else if (storage !== undefined && !mirrorSupported() && !pageCopiesPossible()) settle(unsaid(anyCopy(Object.keys(storage))));
    } catch {
      // Blocked storage keeps nothing between sessions either.
      settle({ known: true, account: null });
    }
  }
  return last;
}

export function readLastAccount(): Promise<LastAccount> {
  const held = heldLastAccount();
  if (held !== null) return Promise.resolve(held);
  reading ??= (async (): Promise<LastAccount> => {
    let raw: string | null;
    try {
      const kept = store();
      raw = await (kept.getOrThrow ?? kept.get)(KEY);
    } catch {
      return last ?? settle({ known: false, unread: true });
    }
    try {
      if (raw !== null) return last ?? settle({ known: true, account: raw });
      const roots = (await (await openMirrorStore())?.roots()) ?? [];
      const found = unsaid(roots.length > 0 || anyCopy(await store().keys()) || (await hasPageCopies()));
      return last ?? settle(found);
    } catch {
      return last ?? settle({ known: false });
    }
  })();
  return reading;
}

export function rememberOwed(): Promise<void> {
  return rememberAccount(OWED);
}

export async function rememberAccount(account: string): Promise<void> {
  if (last?.known === true && last.account === account) return;
  // Not read at this start: the next one reads it again. Only a clean-up may replace it.
  if (last?.known === false && last.unread === true && account !== OWED) return;
  settle({ known: true, account });
  await store().set(KEY, account).catch(() => {});
}

export async function rememberNobody(): Promise<void> {
  settle({ known: true, account: null });
  await store().remove(KEY).catch(() => {});
}
