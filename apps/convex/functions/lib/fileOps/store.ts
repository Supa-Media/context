/**
 * The limits every file operation respects, and the slice of `ContextStore`
 * they run against.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import { type ScaffoldStore } from "../scaffold";

/* -------------------------------------------------------------------------- */
/*                                   limits                                   */
/* -------------------------------------------------------------------------- */

/** S3 caps keys at 1024; the gateway's `normalizePath` caps paths at 512. */
export const MAX_PATH_LENGTH = 512;
/** One note. Generous for markdown, small enough that a paste cannot DoS an action. */
export const MAX_NOTE_BYTES = 2_000_000;
/** Pages of a listing we will walk. 1000 keys each. */
// Matched to the gateway's own `LIST_PAGE_CAP`. They disagreed at 20 vs 100,
// which meant a folder `list_notes` walked happily was refused by the console —
// and the page size is a *hint*: S3 may return fewer keys than `max-keys` and
// some providers document `limit` as approximate, so the object count this actually
// corresponds to is provider-dependent and can be far lower than the arithmetic
// suggests. A cap that fires on an ordinary folder is an outage, and the answer
// here is a refusal rather than a silent half-operation.
export const LIST_PAGE_CAP = 100;
/** Keys a single folder move/copy/delete may touch. Same cap the gateway uses. */
export const FOLDER_OPERATION_CAP = 500;
/** Attempts at the compare-and-swap that rewrites `privacy.md`. */
export const MANIFEST_CAS_ATTEMPTS = 5;
export const TRASH_ROOT = ".context/trash";
/**
 * Copies of mail, calendar, chat, contacts and iMessage that Context made
 * before it stopped copying them (owner, 2026-10-21;
 * `docs/decisions/communications/live-not-copied.md`): their rows moved here,
 * hidden as the trash is, never erased by a timer, still in Download as
 * folders, and deleted only when the owner asks (`functions/oldCopies.ts`).
 */
export const OLD_COPIES_ROOT = ".context/old-copies";

/** Whether `path` is under a root a row moves into without taking rules, links or pins: the trash, or old copies. */
export function underHiddenRoot(path: string): boolean {
  return path.startsWith(`${TRASH_ROOT}/`) || path.startsWith(`${OLD_COPIES_ROOT}/`);
}

/**
 * Retired as a constant: which folder is *the* archive is a question about the
 * context's own manifest, not a literal. See `archiveRoot` in `lib/archiveRoots.ts`.
 */

/* -------------------------------------------------------------------------- */
/*                                   store                                    */
/* -------------------------------------------------------------------------- */

/**
 * The slice of `ContextStore` these operations use.
 *
 * `ScaffoldStore` already declares `get`/`put`/`list` structurally (the adapter
 * is JSDoc-typed JavaScript whose typedefs are not importable bindings); this
 * adds the `delete` and the capability descriptor. The real `S3Store` satisfies
 * it by construction, and the tests run the real adapter against a wire-level
 * stub.
 */
export interface FileStore extends ScaffoldStore {
  oneRead?(outer: FileStore): FileStore;
  noteIdAt?(path: string): Promise<string | null>;
  /** A single level, including implied folder prefixes, on indexed stores. */
  listLevel?: ScaffoldStore["list"];
  delete(
    key: string,
    options?: { onlyIf?: { etagMatches?: string } },
  ): Promise<void | null>;
  /** Metadata without the body, where the adapter has it: `null` when absent. */
  head?(key: string): Promise<{ etag?: string; size?: number } | null>;
  capabilities?: {
    conditionalWrite: boolean;
    conditionalCreate?: boolean;
    conditionalDelete?: boolean;
    /** `"same-store"` where the bucket proved at connect that it copies server-side with preconditions. */
    serverSideCopy?: "same-store" | false;
  };
}
