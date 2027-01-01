/** What one search found, and whether there was an index to find it in. */
export interface SearchAnswer {
  /** `meaningOnly`: found by what the note is about, not by the words typed. */
  hits: { path: string; title: string; snippets: string[]; meaningOnly?: boolean }[];
  /**
   * Nothing has indexed this context yet, so this is not "no matches" — see
   * `searchNotes` in the control plane's `lib/fileOps.ts`.
   */
  indexMissing: boolean;
  /**
   * The index is behind the bucket, so an empty answer may simply be a note
   * the backfill has not reached. Distinguishing this is the difference
   * between "you have not written that down" and "we have not read it yet",
   * and the first is a lie the console is not entitled to tell.
   */
  indexIncomplete: boolean;
  /**
   * Some of this caller's own visible notes hold more messages than the
   * search index can keep in full, so a term that only appeared in a
   * message the index had to drop will not surface here even though the
   * note itself still exists.
   *
   * The opposite claim from `indexIncomplete`, and never folded into it:
   * that one means "a pass helps, ask again"; this one does not resolve by
   * searching again — a shed note stays that way until it shrinks or the
   * index gets more room. See `docs/decisions/search.md`, "A shed index
   * must say so to the caller it happened to", and the same fact as
   * `apps/mcp/src/index.js`'s `toolSearchNotes` and `orient` render for an
   * AI client — this must not tell a person a fourth, different story.
   */
  reducedRecall: boolean;
  /**
   * Which of the caller's own visible notes those are.
   *
   * Already filtered through this scope's `canSee` on the server, the same
   * as every path in `hits` — safe to render as-is. Never truncated here:
   * `reducedRecallMessage` in `useContextSearch.ts` is where the rendered
   * list is bounded, so a programmatic reader of this field still gets the
   * whole thing.
   */
  reducedRecallNotes: string[];
}

/** Another context something can be moved into, as the picker prints it. */
export interface MoveDestination {
  id: string;
  /** The addressable name, with its `@`. */
  label: string;
  displayName: string;
  /** Kept on somebody's computer, which a note goes to or from by another way (`fileBrowser/moveAcross.ts`). */
  local?: true;
}

/**
 * A move out of this context, while it runs and for a while after.
 *
 * A move between contexts is the one file operation the console does not
 * finish inside the press: the bytes cross a tenancy boundary a batch at a
 * time, and a folder can be arbitrarily large. So it reports rather than
 * blocks — `objects` climbs, and `status` settles on something a person can
 * act on.
 */
export interface ContextMoveProgress {
  id: string;
  from: string;
  to: string;
  /** Where it is going, as `@name`. The id where the name is not known. */
  destination: string;
  status: "moving" | "complete" | "failed";
  /** Notes and files landed at the other end and removed from this one. */
  objects: number;
  /**
   * What stayed behind, and why it had to.
   *
   * Today that is one reason — a note encrypted to this context's key, whose
   * ciphertext elsewhere is a note nobody could ever open. Reported rather
   * than swallowed: "moved, except for three of them" is a fact the person
   * needs before they go looking in the other context.
   */
  skipped: readonly { path: string; reason: "encrypted" | "too_large" }[];
  error?: string;
  /** The viewer started it, and it stopped for something trying again can get past: the app may take it up by itself. */
  resumable?: boolean;
}

/**
 * A note this console renamed: `from` is where it was, `to` where it is now.
 *
 * A new `id` per rename, so renaming a note back — an undo — is a change the
 * tab strip sees rather than a value equal to one it has already followed.
 */
export interface NoteRename {
  id: number;
  from: string;
  to: string;
}

/**
 * The console's one editor, lent to a folder page's side peek (the owner,
 * 2026-09-28: "the side panel shouldnt be read only, it should be editable").
 *
 * The peek does not get an editor of its own. It puts the peeked note into
 * *the* editor — the same draft, autosave, unsaved-changes guard, conflict
 * and collaboration room a note opened from the tree gets — while the
 * selection, the address and the page stay on the folder. That is safe
 * because a folder page holds no note in the editor (`select` of a folder
 * closes it), so there is nothing for the peek to compete with. See "The
 * side panel" in `docs/decisions/folder-lists.md`.
 */
export interface BesideEditing {
  /**
   * Put the note at `path` in the editor, beside the folder on screen: what
   * `select` does — the autosave flushed and the guard asked first — without
   * moving the selection. False when the guard refused. Absent where the
   * console has no editor to lend (the landing page's demo).
   */
  openBeside?: (path: string) => boolean;
  /**
   * Take the note at `path` back out of the editor as the peek closes: the
   * autosave flushed and the guard asked, as leaving any note is. Nothing
   * when the editor holds something else, or when the note became the
   * selection (Expand), which then keeps it open.
   */
  closeBeside?: (path: string) => boolean;
  /** The note the editor holds only for the peek, or null: the tab strip opens no tab for it. */
  beside?: string | null;
}

/** A note that just closed because this person deleted it, or the folder it was in. */
export interface LeftNote {
  path: string;
  /** The folder what was deleted sat in, where a phone goes back to. */
  folder: string;
}

/** A note in the trash that is on screen: read-only, with Restore (`useTrashedNote`). */
export interface TrashedNote {
  /** Where the note was, and where Restore puts it back. */
  path: string;
  /** The trash key it went to. */
  trash: string;
  /** Whether it went while the person was reading it, rather than being opened from the trash. */
  whileOpen?: boolean;
  /** When it went. */
  at: number;
  /** Whether the person looking at it moved it there. */
  byYou: boolean;
  /** "@ana", or `null` when the mover has no name to show. */
  byName: string | null;
  /** When the trash erases it for good (`trash.ts`); absent until the server has said. */
  eraseAt?: number | null;
}

export interface TrashedEditing {
  /** The open note this person's own delete just closed: the tab strip keeps its place and picks where to go. */
  left?: LeftNote | null;
  /** `left` has happened and the strip has not said what opens instead: the address waits for it. */
  leaving?: boolean;
  /** Where the strip went after `left` (`null`: nowhere), so Undo can tell that from the person moving on. */
  landed?: (path: string | null) => void;
  /** The open note when it is in the trash, or null. Absent where nothing is ever trashed in place. */
  trashed?: TrashedNote | null;
  /** Put the trashed note back where it was, and go on editing it there. */
  restoreTrashed?: () => void;
  /** True while that restore is on its way. */
  restoringTrashed?: boolean;
  /**
   * The open note its folder no longer lists, kept open on purpose: in the
   * trash, or being looked into after it left (`useFollowMoves`). The tab
   * strip does not close its tab for being missing.
   */
  keptOpen?: string | null;
}

/**
 * What asking the server about a link's missing path answered, before a press makes a note there.
 *
 * `found` is a note at that path, or at the new path a move forwarded it to. `missing` is the server's own
 * `FILE_NOT_FOUND`: no note is there for this reader, so making one is the link-makes-note behaviour. `failed` is
 * every other way the read can end — refused, errored, timed out — which is never read as absent, so a failed check
 * never writes an empty note at an old link's path.
 */
export type NotePathProbe =
  | { kind: "found"; path: string }
  | { kind: "missing" }
  | { kind: "failed" };
