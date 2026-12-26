/**
 * What a shell keeps on this computer for the page: a second copy of unsent
 * typing, and the offline copy of the notes.
 *
 * Optional at every version, and never a reason to refuse a shell: the Electron
 * shell has none and the page then keeps both in the browser's own storage, as
 * it always has. A shell whose store will not open leaves the member off. That
 * is why this is read by its own function here and has no row in `bridge.ts`.
 *
 * The page owns what every string means (`apps/mobile/features/offline`). The
 * shell stores them (`apps/desktop-tauri/crates/offline-store`).
 */

type Scope = "private" | "team";
type Slot = "current" | "base" | "pictures" | "lists";

export interface UnsentRow {
  key: string;
  /** `null` when the page removed the key and has not yet said it can be forgotten. */
  value: string | null;
  at: number;
}

export interface UnsentStore {
  unsentRows(): Promise<UnsentRow[]>;
  /** Answers once it is on the disk. `null` records a removal. */
  setUnsent(key: string, value: string | null, at: number): Promise<void>;
  forgetUnsent(key: string): Promise<void>;
}

export interface NotesCopy {
  readIndex(scope: Scope, workspaceId: string): Promise<string | null>;
  writeIndex(scope: Scope, workspaceId: string, json: string): Promise<void>;
  /**
   * Changes some rows of a list without sending the rest. `meta` is the list
   * without its rows, as JSON. `false` when there is no list and no `meta` to
   * start one. Optional: a shell from before it is sent the whole list.
   */
  applyIndex?(
    scope: Scope,
    workspaceId: string,
    put: readonly unknown[],
    remove: readonly string[],
    meta: string | null,
  ): Promise<boolean>;
  readBody(scope: Scope, workspaceId: string, slot: Slot, path: string): Promise<string | null>;
  writeBody(scope: Scope, workspaceId: string, slot: Slot, path: string, text: string): Promise<void>;
  /**
   * One note whole, at the version the list names for it, or `null` when this
   * computer does not hold it. `entry` is its row in the list.
   */
  readNote(scope: Scope, workspaceId: string, path: string): Promise<{ entry: unknown; text: string } | null>;
  removeBody(scope: Scope, workspaceId: string, slot: Slot, path: string): Promise<void>;
  roots(): Promise<{ scope: Scope; workspaceId: string }[]>;
  forgetWorkspace(workspaceId: string): Promise<void>;
  clearAll(): Promise<void>;
}

export interface LastLook {
  /**
   * Nobody is signed in, so the picture of the last screen that the next launch
   * would open on is deleted. Optional: a shell from before it still has a store.
   */
  forgetPicture?(): Promise<void>;
}

export type OfflineStoreBridge = UnsentStore & NotesCopy & LastLook;

/** Every method but the optional ones. A shell answers them all or offers none. */
const METHODS = [
  "unsentRows",
  "setUnsent",
  "forgetUnsent",
  "readIndex",
  "writeIndex",
  "readBody",
  "writeBody",
  "readNote",
  "removeBody",
  "roots",
  "forgetWorkspace",
  "clearAll",
] as const satisfies readonly (keyof OfflineStoreBridge)[];

/** The shell's store, or `null` where there is none or it is missing a method. */
export function offlineStoreOf(bridge: { offlineStore?: unknown } | null): OfflineStoreBridge | null {
  try {
    const store = bridge?.offlineStore;
    if (store === null || typeof store !== "object") return null;
    const whole = METHODS.every((name) => typeof (store as Record<string, unknown>)[name] === "function");
    return whole ? (store as OfflineStoreBridge) : null;
  } catch {
    return null;
  }
}
