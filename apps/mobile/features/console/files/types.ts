/**
 * What the file editor works with.
 *
 * These mirror the return validators of `apps/convex/functions/files.ts`
 * exactly. They are declared rather than imported from the generated Convex
 * types for one reason: the landing page's read-only demo builds the same
 * shapes from local data with no backend at all, so the components have to
 * take a plain interface, not a Convex query result.
 */

/**
 * What a note or folder reads as.
 *
 * The two tiers, plus a rule that names a group (`@supa-leads`). The third
 * case is not a third tier — `Scope`, the caller's clearance, is still
 * two-valued — but it is a distinct thing to SAY, and saying it wrong is the
 * defect `privacy/words.ts` opens by naming: a group note rendered as
 * "Private" tells an owner that nobody but them can read it, which is the
 * overstatement that module exists to prevent.
 */
export type Visibility = "private" | "team" | `@${string}`;

/**
 * What the console may SET, as against what it may display.
 *
 * Two-valued, and it stays that way for the same reason the control plane's
 * argument validator does: a group rule is written by the group controls, never
 * by the private/team switch, so a widened setter would be a second way to mint
 * one. The asymmetry with `Visibility` is deliberate — read wide, write narrow.
 */
export type SettableVisibility = "private" | "team";

/**
 * Whether a visibility is a row's own list token (`@#<noteId>`, `lib/nodes/rowAccess.ts`): a note or folder held to
 * the people it is shared with, members or named. It has group shape so the engine can compare it, but it is an id,
 * never a name anybody typed, so nothing may print it.
 */
export function isListToken(visibility: Visibility): boolean {
  return visibility.startsWith("@#");
}

/** The short word for a visibility on a marker or pill: the tier, the group's name, or `shared` for a list token. */
export function visibilityLabel(visibility: Visibility): string {
  return isListToken(visibility) ? "shared" : visibility;
}

/** Whether a visibility names a group rather than one of the two tiers. */
export function isGroupVisibility(visibility: Visibility): visibility is `@${string}` {
  return visibility !== "private" && visibility !== "team";
}

export interface FileEntry {
  kind: "file" | "folder";
  /** Bucket-relative. `1-projects/foo.md`, never namespaced. */
  path: string;
  name: string;
  /** What a `team` caller would be allowed to see. */
  visibility: Visibility;
  /** The folder default this path inherits, ignoring any exact-note exception. */
  inherited: Visibility;
  /**
   * `visibility !== inherited`. The tree marks **only these**.
   *
   * This is the whole UI rule, and it is a property of the data rather than a
   * styling choice: `privacy.md` is folder defaults plus exact-note
   * exceptions, so a marker on every file would be drawing the defaults twice
   * and burying the exceptions. The folder's default goes on the folder row.
   */
  exception: boolean;
  /** `privacy.md`: readable, explained, never typed into. */
  readOnly: boolean;
  size?: number;
  updatedAt?: number;
  /**
   * A built-in folder's job (`inbox`, `projects`, `website`, …), under the
   * job's original name whatever the folder is called now. Folders only.
   */
  role?: string;
  /** A row's place among its siblings, once somebody set one (`folderOrder.set`): a folder's, or a note's in custom order. */
  order?: number;
  /** When the row was made (`listingSort.cjs` sorts by it). */
  createdAt?: number;
  /** A folder's own Sort setting (`functions/folderSort.ts`), on its entry in its parent's listing. */
  sort?: string;
  /** On a folder in Archive: the built-in folder it is the archive copy of, drawn grey with a box (`JobIcon`). */
  archiveOf?: string;
}

export interface FolderListing {
  path: string;
  /** The folder's own default. Shown on the folder row. */
  folderDefault: Visibility;
  entries: FileEntry[];
  truncated: boolean;
  /** False when `privacy.md` is missing or unparseable — nothing can be shared. */
  manifestUsable: boolean;
  /** The folder's own built-in job, so a nested Website knows it before its parent lists (`folderRoles.cjs`). */
  role?: string;
  /** The Sort setting the folder draws by, its own or the nearest above it that is passed down (`listingSort.cjs`). */
  sort?: string;
}

export interface OpenNote {
  path: string;
  text: string;
  etag: string;
  /** Provider object version used by the offline mirror's freshness check. */
  rawEtag?: string;
  noteId?: string;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
  readOnly: boolean;
  /**
   * The note is stored encrypted, and `text` is its ciphertext.
   *
   * Optional, and absent means "not encrypted" — which is the honest default
   * for the landing page's demo notes and for anything a build older than the
   * field produced. The *protection* does not ride on this: the control plane
   * forces `readOnly` true for an encrypted note, so a console that ignores
   * this field still refuses to edit one. What this adds is the explanation,
   * because "read-only" is the wrong sentence for a note whose content is
   * simply not here. See `docs/decisions/encryption.md`.
   */
  encrypted?: boolean;
  /**
   * A browser's saved copy of this note, shown while the current version is asked (`app.browser-copy`, SUPA-272
   * option C). Always with `readOnly`, which holds the editor shut until the current version replaces it; this says
   * why, so the page does not explain it as `privacy.md`. Never stored: `instantCopy` adds it to what it serves.
   */
  heldCopy?: boolean;
}

/** How a save's conflict check was performed. See `WriteResult` in fileOps.ts. */
export type ConflictCheck = "conditional" | "read-compare";

export interface SaveResult {
  path: string;
  etag: string;
  conflictCheck: ConflictCheck;
}

/**
 * A failure the editor can talk about.
 *
 * `code` is the `ConvexError` code from `functions/files.ts`; `currentEtag` is
 * present on a `CONFLICT` so the console can offer to reload the version that
 * actually exists.
 */
export interface FileError {
  code: string;
  message: string;
  currentEtag?: string;
}
