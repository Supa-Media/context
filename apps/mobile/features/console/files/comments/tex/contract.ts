/**
 * Tex inside a note: the contract between the editor and the gateway's
 * headless note run, and the one facet the editor reads it through.
 *
 * A Tex run in a note is always a comment thread. The selection toolbar's Tex
 * button (⌘L) opens a comment prefilled "@Tex ", the comment button (⌘M) a
 * plain one, and either thread brings Tex in whenever a message names @Tex
 * (Dev2, 2026-11-20, mock https://claude.ai/artifact/G8Udcec7fUh8jD7dnHkUN7).
 *
 * The gateway half is `POST /tex/note-run` (section D1). It streams what Tex
 * does and returns its answer and, when asked for a change, the whole new
 * text for the highlighted words. It never writes the note and never writes
 * the person's 1:1 chat: **the editor writes** the edit into the note and
 * Tex's answer into the comments block (`- <at> Tex: …`), through the live
 * collaboration binding, so everyone in the note sees it at once and no
 * server write races the open editor. The edit is applied directly, one step
 * that ⌘Z takes back (`runner.ts`); `Tex suggests` lines with Keep and Undo
 * are only what earlier runs wrote (`packages/shared/src/comments.cjs`).
 *
 * The run uses the asker's own access: Sayo's run reads what Sayo can see.
 */

import { Facet } from "@codemirror/state";

/** The author Tex's lines are signed with. No `@`, so `isPerson` reads it as an agent. */
export const TEX_AUTHOR = "Tex";

/** One message of the thread so far, oldest first, as the run is told it. */
export interface NoteRunTurn {
  who: string;
  body: string;
}

/** What the editor sends to start a run. */
export interface NoteRunRequest {
  /** The workspace id the note lives in. */
  workspace: string;
  noteId: string;
  path: string;
  /** The comment thread the run belongs to. */
  thread: string;
  /** The highlighted words ("" at a bare caret) and up to 200 characters either side. */
  anchor: { text: string; before: string; after: string };
  /** The message that brought Tex in, with "@Tex" taken out. */
  ask: string;
  history: NoteRunTurn[];
  /** Tex's pending suggestion when this run revises it, else null. */
  pending: string | null;
  /** A thread on a sheet's cell: its row in the file (from 0) and its column. Absent on a note. */
  cell?: { row: number; column: string };
}

/** One line of the run's NDJSON stream. */
export type NoteRunEvent =
  | { type: "step"; id: string; label: string; state: "running" | "done"; ms?: number; source?: string }
  | { type: "answer"; text: string }
  /** The whole new text for the anchored words; a later one supersedes an earlier one. */
  | { type: "edit"; replace: string }
  /** A sheet cell's run: Tex's changes to the sheet, rows numbered from 1 (Tex's `gateway/agent/noteRunSheet.js`). */
  | { type: "sheet"; changes: { cells: { row: number; column: string; value: string }[]; append: Record<string, string>[]; delete: number[] } }
  | { type: "done"; runId: string; sources: string[] }
  | { type: "error"; message: string };

/** One row of the note's "Tex in this note" log, as `GET /tex/note-runs` lists it. */
export interface NoteRunRow {
  runId: string;
  /** The asker's `@handle`. */
  who: string;
  ask: string;
  /** One line on what Tex did. */
  out: string;
  sources: string[];
  /** ISO time. */
  at: string;
  /** True when the run used something only the asker can see. */
  private: boolean;
}

/** An open @ list, waiting on people who land after it was drawn. */
export interface PeopleListener {
  live(): boolean;
  changed(): void;
}

/** Somebody who can be @-mentioned in a thread, besides Tex. */
export interface Mentionable {
  /** `@handle`. */
  handle: string;
  /** What the menu shows. */
  name: string;
  /** A bot (listed after the people), or a person; a person when absent. */
  kind?: "person" | "bot";
  /** The delegate their card names, in words ("Grok Bot"): a mention of them goes there first. */
  delegate?: string;
  /** They can't open this note, so they can't be mentioned in it: the comments door's check says so (`useMentionAccess.ts`). */
  cantOpen?: boolean;
}

/**
 * What the surface around the editor gives Tex in a note. Absent (the
 * facet's default) means no Tex here: a guest page, a signed-out visitor, a
 * note with no room. The Tex button is then not drawn; comments still work.
 */
export interface TexInNoteHost {
  /** Start a run. Yields the stream's events and ends after `done` or `error`; never throws. */
  run(request: NoteRunRequest, signal: AbortSignal): AsyncIterable<NoteRunEvent>;
  /** The note's log, or a sentence saying why it could not be read. */
  runs(): Promise<NoteRunRow[] | { error: string }>;
  /** The note being edited, for the request. */
  note(): { workspace: string; noteId: string; path: string } | null;
  /** People the mention menu offers after Tex. */
  people(): Mentionable[];
  /** Whether `people` is the whole list: false while it is being read, or where a read failed, so no name is said to be missing. */
  peopleKnown?(): boolean;
  /** Told when `people` changes, for as long as the listener is `live`. */
  onPeople?(listener: PeopleListener): void;
  /** Who of `names` (bare handles) a mention in this note reaches nobody by; null where that can't be told. */
  unreached?(names: readonly string[]): Promise<ReadonlySet<string> | null>;
  /** Told when a run in this editor finishes, so the log can refresh. */
  onRunDone?(runId: string): void;
  /** Told when Tex starts or stops working in this note, for the presence avatar. */
  onRunning?(running: boolean): void;
}

export const texInNoteHost = Facet.define<TexInNoteHost | null, TexInNoteHost | null>({
  combine: (values) => values.find((value) => value !== null) ?? null,
});
