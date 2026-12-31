import type { Presence } from "../../presence/usePresence";
import type { EditorState } from "../editor";

/** What a visitor's note foot says: where their edits actually are. */
export const LOCAL_ONLY = "Your edits stay in this tab";

/**
 * What the foot of the note says and offers, derived once per render of
 * `NoteEditor` from values it already holds.
 */
export function noteFoot({
  state,
  presence,
  editable,
  compact,
  button,
  local = false,
  ownBucket = false,
}: {
  state: EditorState;
  presence: Presence | undefined;
  editable: boolean;
  compact: boolean;
  button: { label: string; disabled: boolean };
  /** A visitor in local-only mode: nothing here reaches a bucket. */
  local?: boolean;
  /** Notes kept in a bucket the owner brought: only then is it named. See `NoteProps.ownBucket`. */
  ownBucket?: boolean;
}): { durability: string; canDiscard: boolean; explains: boolean; manualSave: boolean } {
  /*
    The line at the foot of the document, resolved once — and the question of
    whether anything belongs down here at all.

    **`decision` is the whole rule, and it is a reversal.** This row used to
    appear for `dirty`, which is the state every keystroke produces: two
    controls, "Discard changes" and "Save", laid across somebody's own text for
    as long as a draft was unwritten — and unwritten means "for the next two
    seconds", because `autosave.ts` writes it the moment typing stops. Neither
    was needed. ⌘S and the autosave timer make the same conditional write, and
    Discard-in-`dirty` was only ever reachable inside that same two-second
    window (once the write lands the baseline moves and it is gone), which is
    what the editor's own undo is for.

    What is left is the states autosave refuses or cannot finish — a failed
    save, a conflict, a draft the offline queue is holding. `editor.ts` is
    explicit that the manual route has to stay reachable there, and those are
    also the only states with something to *explain*, so the sentence comes
    back at a pointer width with them rather than staying compact-only: the
    words are the error message itself ("we don't know whether that save
    landed"), and a crit chip in the top bar cannot carry a paragraph.

    Every other state says it in the top bar's `SaveMark` — "Saving soon",
    "Saving…", "Saved" — which is a claim you can read without anything
    standing over the note. See `status.ts`'s `saveChip`.
  */
  const collaborationStatus = presence?.collaboration?.status;
  const durability =
    /*
      The homepage's visitor, whose edits live in this browser tab and never
      reach a bucket — they have none. Every arm below is a claim about a
      bucket ("Saved in your bucket" is the default), so the visitor gets the
      true sentence instead, the one `SaveMark`'s `local` already says in the
      top bar. `empty`, `error` and `conflict` keep their own words: the first
      says nothing and the other two are about what went wrong, not where the
      text is.
    */
    /*
      A visitor who cannot edit at all (a shared link's reader) has no edits to
      place anywhere, and their note is not in a bucket of theirs either, so
      the foot says nothing rather than either sentence.
    */
    local && !editable
      ? ""
      : local && state.status !== "empty" && state.status !== "error" && state.status !== "conflict"
      ? LOCAL_ONLY
      : presence?.collaboration?.message ??
    // "local" is also a note just opened from this device's copy with nothing of
    // its own to send: that is a read, not a save waiting to sync.
    (collaborationStatus === "local" && (presence?.collaboration?.pending ?? 0) === 0
      ? "Read from this device"
      : collaborationStatus === "local"
      ? "Saved on this device; syncing soon."
      : collaborationStatus === "syncing"
        ? ownBucket ? "Syncing to your bucket…" : "Syncing…"
        : collaborationStatus === "saved"
          ? savedLine(ownBucket)
          : statusLine(state, ownBucket));
  const decision =
    state.status === "error" || state.status === "conflict" || state.status === "queued";
  /*
    `conflict` is not here, and that is unchanged: its way out is "Overwrite
    theirs" beside the resolver, not a third verb. `queued` is, and that is not
    a nicety — Save is dead in that state (the queue already holds the newest
    text), so without this there is no control on screen that lets somebody
    change their mind about an edit made offline, and the way out would be to
    retype the original and wait for it to sync. Pressing it drops the queued
    write as well as the draft; see `discard` in `useFileBrowser`.
  */
  const canDiscard = editable && (state.status === "error" || state.status === "queued");
  /*
    Where the sentence is drawn: only where the words *are* the message —
    `error` and `queued` both print `state.message`, which is a paragraph no
    word in a bar can hold — and, on a phone, where nothing else on screen can
    say it: a visitor's "Your edits stay in this tab", and what the note's
    live room has to report. A phone drew it under every note until 2026-12-22
    ("Saved", at the foot of each one); the bar over the note says "Offline"
    or "Queued" when there is something to know, and all being well is not.

    `conflict` is `decision` too and is deliberately not here. Its line is the
    single word "Conflict", and the conflict notice a few lines up has already
    said that at length, with the two buttons for answering it. A pointer
    layout would be printing the word under the paragraph explaining it.
  */
  const explains =
    durability !== "" &&
    (state.status === "error" ||
      state.status === "queued" ||
      // The server refused these words (a delegate seat): said at every width, as the mark in the bar has no room for why.
      ((state.refusal ?? presence?.collaboration?.refusal) !== undefined && state.status !== "conflict") ||
      // Sync is turning this note's words away: said at every width, as the mark in the bar has no room for why.
      (presence?.collaboration?.unsynced !== undefined && state.status !== "conflict") ||
      (compact && state.status !== "conflict" && (local || typeof presence?.collaboration?.message === "string")));
  /* The manual write, where autosave will not make it — on a phone too, now.
     It was pointer-only because the phone's bottom row carried a `✓` Save;
     that key went with the five-key capsule (owner, 2026-09-27), and this row,
     beside the sentence saying why the save failed, is the one place left a
     thumb can retry it from. */
  const manualSave = !button.disabled && decision;
  return { durability, canDiscard, explains, manualSave };
}

/**
 * Where this note actually is, in one sentence — or nothing.
 *
 * **Every arm of this switch is a durability claim, and the default is the
 * strongest one in the product.** "Saved in your bucket" is the promise the
 * whole thing rests on, so a state that reaches it without being in the bucket
 * is not a copy defect, it is the console lying about somebody's writing. Two
 * of the states the offline queue adds are exactly that shape, and both are
 * named here rather than left to fall through:
 *
 *  - `queued` — written down on this device; the bucket has never heard of it.
 *  - `clean` **with `fromCache`** — the body came off this device, and nothing
 *    has asked the bucket about it since.
 *
 * `empty` answers `""` for the same reason and it is not tidiness: an editor
 * with no note in it would otherwise reach the default and claim a file nobody
 * opened is safely stored. The caller draws no line at all for `""`.
 *
 * `__tests__/offlineEditorRender.test.ts` mounts the editor and asserts on the
 * words, because none of this is visible to a pure test — `statusLine` is
 * private and every one of these is a legal `EditorState` either way.
 */
/**
 * The resting line. "Saved in your bucket" only where the owner brought the
 * bucket; on storage Context runs, plainly "Saved" (Steve Jobs's copy call for
 * the sign-in redo, SUPA-199, 2026-12-09).
 */
export function savedLine(ownBucket: boolean): string {
  return ownBucket ? "Saved in your bucket" : "Saved";
}

export function statusLine(state: EditorState, ownBucket = true): string {
  switch (state.status) {
    case "empty":
      return "";
    case "dirty":
      /*
        Not "Unsaved changes". The three lines this switch can print for a
        note being worked on now read as one progression — "Saving soon",
        "Saving…", "Saved in your bucket" — and the first of them is a
        statement about what is about to happen rather than a debt. See
        `status.ts`, which makes the same change to the strip and argues the
        tone.
      */
      return "Saving soon";
    case "saving":
      return "Saving…";
    /*
      `queued` reads its own message rather than falling through to the resting
      line. That line is "Saved in your bucket", which is precisely the claim a
      queued draft cannot make — the text is written down on this device and the
      bucket has never heard of it.
    */
    case "queued":
    case "saved":
    case "error":
      return state.message ?? "";
    case "conflict":
      return "Conflict";
    default:
      // Same reason, for a body that came off the device rather than out of the
      // bucket. `status.ts` carries how old the copy is; this says only where
      // it came from.
      return state.fromCache === true ? "Read from this device" : savedLine(ownBucket);
  }
}
