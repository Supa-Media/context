import { setupKeys } from "../agentSetup/progress";
import { placeKeys } from "../console/lastPlace";
import { ownedKeys } from "./keys";
import { openMirrorStore } from "./mirrorStore";
import type { MirrorStore } from "./mirrorStoreCore";

/** Is this a saved copy, for a key that is not filed by account (`filed.ts`)? */
export function isSavedCopy(key: string): boolean {
  return ownedKeys([key]).length > 0 || placeKeys([key]).length > 0 || setupKeys([key]).length > 0;
}

let owed = false;

/**
 * Is a clean-up of this device's saved copies still owed? Until it is done the
 * device works as one that keeps none: nothing saved is listed, opened or added
 * to. Waiting edits are filed by account and carry on as usual.
 */
export function cleanUpOwed(): boolean {
  return owed;
}

/** Set by `lastAccount.ts` alone, with the record it keeps on the device. */
export function setCleanUpOwed(next: boolean): void {
  owed = next;
}

/**
 * The offline copy, for everything that shows it or adds to it. Only a
 * clean-up, and work filed by account, open `openMirrorStore` itself.
 */
export async function openSavedCopies(): Promise<MirrorStore | null> {
  return owed ? null : openMirrorStore();
}
