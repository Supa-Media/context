/** File waiting edits by account. */
import { LAST_ACCOUNT as KEY } from "./account";
import { memoryStore, type KeyValueStore } from "./memory";
import { placeKeys } from "../console/lastPlace";
import { ownedKeys } from "./keys";
import { mirrorSupported, openMirrorStore } from "./mirrorStore";
import { setCleanUpOwed } from "./savedCopies";
import { openStore } from "./store";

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
      // The desktop app keeps copies outside this storage, so there it has to be asked (`readLastAccount`).
      else if (storage !== undefined && !mirrorSupported()) settle(unsaid(anyCopy(Object.keys(storage))));
    } catch {
      // Blocked storage keeps nothing between sessions either.
      settle({ known: true, account: null });
    }
  }
  return last;
}

/**
 * How long a signed-in start with no record waits to hear whether anything is saved here. The app draws nothing until
 * then (`AccountBoundary`). Well past a slow start, which can hold the app up for seconds: given up on too early,
 * a phone in good order would go without its saved notes until the next start.
 */
export const SAVED_COPIES_WAIT_MS = 10_000;

const savedHere = async () =>
  ((await (await openMirrorStore())?.roots()) ?? []).length > 0 || anyCopy(await store().keys());

/** A store that never answers counts as one that failed: copies may be here, in nobody's name. */
function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), SAVED_COPIES_WAIT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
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
      const found = unsaid(await inTime(savedHere()));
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
