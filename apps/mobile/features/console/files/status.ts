/**
 * The status bar's content, as data.
 *
 * No React and no `react-native` import, for the same reason `editor.ts` has
 * none: the console's Jest suite runs in plain node, and the interesting rules
 * here are about *what a person is told*, not about how it is painted.
 *
 * One of those rules is load-bearing rather than cosmetic. `CLAUDE.md`:
 *
 *   > R2 supports `onlyIf: { etagMatches }` natively and AWS S3 supports
 *   > conditional `If-Match` writes; **B2 and Wasabi do not reliably.** Probe
 *   > capability at connect time and degrade honestly — never silently drop
 *   > conflict detection.
 *
 * "Degrade honestly" has to be visible somewhere or it is not honest, and this
 * strip is where. A bucket that cannot do a conditional write still saves, and
 * still usually catches a conflict — but "usually" is a different promise from
 * "atomically", and the person typing is the one who should get to know which
 * one they are living under. So the `read-compare` segment is `warn`, it says
 * what the weaker check actually does, and it is never omitted.
 *
 * Nothing here may carry note text. This repository is public and the same rule
 * that keeps note content out of structured logs keeps it out of the UI chrome:
 * counts and states are derived *from* the draft, never quoted from it.
 */

import type { EditorState } from "./editor";
import type { ConflictCheck } from "./types";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { stripComments } from "@context/shared/src/comments.cjs";
import { connectionLine, queueLine, type SyncFacts } from "../../offline/copy";
import { CHECK_DETAIL, COULDNT_CHECK, olderCount, olderDetail } from "./olderEdits/words";

/**
 * What the save claim is made from.
 *
 * Its own interface because the claim itself is no longer part of the strip —
 * `saveChip` answers it and the top bar draws it, beside the bucket it is
 * about. A caller that wants only that does not have to invent a
 * `storageLabel` it has no use for.
 */
export interface SaveFacts {
  /** The open note is in the trash: nothing is being saved, so nothing is said about it. */
  trashed?: boolean;
  editor: EditorState;
  /** Wall-clock ms, passed in so this stays pure and testable. */
  now: number;
  /** When the open note was last saved in this session. */
  savedAt?: number;
  /** The workspace lives on this Mac, so that is where a save went. */
  onThisMac?: boolean;
}

export interface StatusFacts extends SaveFacts {
  /** From the last SaveResult. `undefined` until something has been saved. */
  conflictCheck?: ConflictCheck;
  /** "R2 · my-bucket", or null when no bucket is bound. */
  storageLabel: string | null;
  /**
   * How much of this context is in the hosted fast-search index — already
   * worded, already toned — or `null` when this viewer is told nothing.
   *
   * **Words in, not a status object**, for exactly the reason `storageLabel`
   * is a string: they are decided once, by `describeIndexProgress` in
   * `features/console/search/fastSearch.ts`, and every surface that draws them
   * reads that one function. Three call sites doing their own arithmetic over
   * `notesIndexed / notesPending` is how one context comes to be 62% here, 63%
   * in the settings card and 61% under the file tree — and a progress figure
   * whose whole job is to be compared with the last one you saw cannot afford
   * that.
   *
   * **`null` means draw nothing, and it is a privacy rule at least as often as
   * it is a loading one.** The backfill counters are owner-only: the index
   * counts every note the context has, private notes included, while a member
   * may read only the `team` tier, so handing them a percentage of that total
   * is handing them the size of what they are not being shown. A member gets
   * `null` and this strip omits the segment. An em dash, a `0%` or a skeleton
   * in its place would say a figure exists and is being kept from them, which
   * is most of what the figure itself would have said.
   *
   * Optional so a console with no fast-search subscription behind it — the
   * landing page's picture of one — simply has no opinion, exactly as `sync`
   * is optional there.
   */
  index?: { label: string; detail: string; tone: "quiet" | "warn" } | null;
  /**
   * The connection, and the writes that have not reached the bucket.
   *
   * Absent on a console with no offline layer under it — the landing page's
   * demo, which has no bucket to be offline from. The sentences themselves live
   * in `features/offline/copy.ts` beside the states they describe; this decides
   * where they sit and in what tone.
   */
  sync?: SyncFacts;
}

export type StatusTone = "quiet" | "ok" | "warn" | "crit";

export interface StatusSegment {
  id:
    | "connection"
    | "queue"
    | "older"
    | "words"
    | "save"
    | "index"
    | "conflictCheck"
    | "storage";
  text: string;
  tone: StatusTone;
  /** Longer explanation for a tooltip / a tap. */
  detail?: string;
}

/**
 * Words in a draft.
 *
 * Whitespace runs separate words, leading and trailing whitespace is not a
 * word, and a hyphenated or apostrophised word is one word — the split is on
 * space, not on punctuation, because "read-compare" is one thing a person
 * wrote and counting it as two would be surprising in a way no reader benefits
 * from.
 *
 * Comments are not the note's words: the anchors and the `comments` block at
 * the end are left out, so a thread does not change the count.
 */
export function countWords(text: string): number {
  const trimmed = stripComments(text).trim();
  if (trimmed === "") return 0;
  return trimmed.split(/\s+/).length;
}

/** 1234 → "1,234". Written out rather than via `toLocaleString`, which varies. */
function group(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function plural(n: number, one: string, many: string): string {
  return `${group(n)} ${n === 1 ? one : many}`;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "just now" → "N minutes ago" → "N hours ago" → "yesterday" → a plain date.
 *
 * A *future* `then` collapses to "just now" rather than counting down. Clocks
 * disagree: the timestamp may have come from a bucket, from another device, or
 * from a machine mid-NTP-correction, and "in -3 minutes" in a status bar is a
 * bug report about us rather than information about the note.
 */
export function relativeTime(then: number, now: number): string {
  const elapsed = now - then;
  if (elapsed < 45_000) return "just now";
  if (elapsed < HOUR) {
    return plural(Math.max(1, Math.round(elapsed / MINUTE)), "minute ago", "minutes ago");
  }
  if (elapsed < DAY) {
    return plural(Math.max(1, Math.floor(elapsed / HOUR)), "hour ago", "hours ago");
  }
  if (elapsed < 2 * DAY) return "yesterday";

  const d = new Date(then);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  const stamp = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return sameYear ? stamp : `${stamp} ${d.getFullYear()}`;
}

/**
 * Whether the open note is in the customer's bucket — the one claim in this
 * module that is about the note rather than about the context.
 *
 * **It is a chip in the top bar now, and it used to be a segment in this
 * strip.** The move is the second half of an argument the strip already won
 * once. The editor drew a Save pill at the foot of the note; the strip said the
 * same thing 40pt below it; the strip kept the claim because it is the surface
 * that never moves, and the pill stayed only in the two states where pressing
 * it does something. What that left was a console where the ordinary act of
 * typing put two controls over somebody's text — "Discard changes" and "Save",
 * in the middle of the screen, for as long as the draft was unwritten — while
 * the sentence that could have said it quietly was at the bottom of the window
 * in 11pt grey, between a word count and a bucket name.
 *
 * So the claim went where a person already looks for the state of their
 * storage: beside the bucket chip, at the top-right, which is a *place* rather
 * than one more fact in a row of facts. The strip keeps everything that is a
 * measurement — the path, the count, the index, how writes are checked, the
 * bucket — and gives up the one thing that changes while you type.
 *
 * Still shaped as a `StatusSegment`, and deliberately: the tones, the ids and
 * the detail strings are the same vocabulary, `StatusBarSegment` can still draw
 * it if the bar ever wants it back, and the states below are pinned by
 * `status.test.ts` exactly as they were. `null` when nothing is open — an idle
 * "Saved" against no note is a claim about a file that is not there.
 */
export function saveChip(facts: SaveFacts): StatusSegment | null {
  const { editor, now, savedAt } = facts;
  const message = editor.message;
  if (facts.trashed === true) return null;

  /*
    The server refused these words for what they change (a delegate seat): not "Saved" and not "Saving soon",
    at any width. The sentence beside it says what to leave as it is.
  */
  if (editor.refusal !== undefined) {
    return { id: "save", text: "Not saved", tone: "crit", detail: editor.refusal };
  }

  /*
    Kept on this device and not on its way (SUPA-368). The note's foot says
    why, and this may not say "Saved" or "Saving soon" beside it.
  */
  if (editor.unsynced !== undefined && (editor.status === "clean" || editor.status === "dirty" || editor.status === "saved")) {
    if (editor.unsynced === "refused") {
      return { id: "save", text: "Queued", tone: "warn", detail: "Sync isn't available right now. Your words are saved on this device." };
    }
    if (editor.unsynced === "discarded") {
      return { id: "save", text: "Not saved", tone: "crit", detail: "You can no longer change this note. Your early typing was not kept." };
    }
    if (editor.unsynced === "offline" || editor.unsynced === "unstored" || editor.unsynced === "unavailable" || editor.unsynced === "error") {
      const detail = {
        offline: "Saved on this device; waiting for a connection.",
        unstored: "Saved in memory; local storage or sync failed, so keep this note open until it recovers.",
        unavailable: "Note unavailable; your changes are kept on this device.",
        error: "Saved on this device; sync failed, so keep this note open until it recovers.",
      }[editor.unsynced];
      return { id: "save", text: "Not saved", tone: "crit", detail };
    }
    return { id: "save", text: "Not saved", tone: "crit", detail: "You can no longer change this note. Your words are kept on this device." };
  }

  switch (editor.status) {
    case "empty":
      // Nothing open, so there is nothing to say about saving. An idle "Saved"
      // against no note would be a claim about a file that is not there.
      return null;

    case "clean":
      /*
        A note read off the device is not "Saved", and calling it that is the
        console telling somebody their context contains something it does not.
        The word changes, the tone changes, and how old the copy is goes in the
        detail — `message` carries it, set by `opened`.
      */
      if (editor.fromCache === true && editor.checking === true) {
        // Shown while the bucket is asked, a moment at most: said, but not as a warning.
        return { id: "save", text: "Checking…", tone: "quiet", detail: message };
      }
      if (editor.fromCache === true) {
        return { id: "save", text: "Cached copy", tone: "warn", detail: message };
      }
      return {
        id: "save",
        text: `Saved${facts.onThisMac === true ? " on this Mac" : ""}${savedAt === undefined ? "" : ` ${relativeTime(savedAt, now)}`}`,
        tone: "quiet",
        detail: message,
      };

    case "dirty":
      /*
        **`quiet`, and it used to be `warn` reading "Unsaved changes".** That
        wording was true when the only way into the bucket was a button: the
        edits really were in the editor until somebody acted. They are not any
        more — the draft is written a couple of seconds after typing stops
        (`autosave.ts`) and is on the device meanwhile — so a standing warning
        over the ordinary act of typing is the console asking to be looked
        after, which is the thing autosave exists to stop.

        The tone is the part worth arguing about, because `warn` is also how
        this strip says "not in your bucket", and for a second or two that is
        still true. It is `quiet` because the state is transient by
        construction and resolves itself: the states that persist without the
        bucket ever hearing about them — `queued`, `error`, a cached body —
        keep their louder tones a few lines down, and those are the ones a
        person actually needs to act on.
      */
      return {
        id: "save",
        text: "Saving soon",
        tone: "quiet",
        detail:
          "Kept on this device, and written to your bucket a moment after you stop typing.",
      };

    case "saving":
      return {
        id: "save",
        text: "Saving…",
        tone: "quiet",
        detail: "Writing to your bucket.",
      };

    case "saved":
      return { id: "save", text: facts.onThisMac === true ? "Saved on this Mac" : "Saved", tone: "ok", detail: message };

    case "queued":
      /*
        `warn`, never `ok`. A queued draft is written down and is not in the
        customer's bucket, and the whole product is that the bucket is the thing
        that is real — so this may not wear the same tone as a save that landed.
        What it is worth is in `message`, which changes with whether the store
        is durable.
      */
      return {
        id: "save",
        text: "Queued",
        tone: "warn",
        detail: message ?? "Waiting for a connection. Not in your bucket yet.",
      };

    case "conflict":
      return {
        id: "save",
        text: "Conflict",
        tone: "crit",
        detail:
          message ??
          "Somebody else wrote this note while you had it open. Your draft is kept — reload theirs, or overwrite it.",
      };

    case "error":
      return {
        id: "save",
        text: "Not saved",
        tone: "crit",
        detail: message ?? "The last save did not complete. Your draft is intact.",
      };
  }
}

/**
 * How the last save checked for a conflict, and what that is worth.
 *
 * Absent only while nothing has been saved yet — in particular it is **never**
 * dropped for `read-compare`, and `read-compare` is never `quiet`. Hiding the
 * weaker guarantee, or dressing it in the same tone as the strong one, is the
 * silent degradation the engineering standard forbids.
 */
function conflictCheckSegment(check: ConflictCheck | undefined): StatusSegment | null {
  if (check === undefined) return null;

  if (check === "conditional") {
    return {
      id: "conflictCheck",
      text: "Conditional writes",
      tone: "quiet",
      detail:
        "This bucket checks the version as part of the write itself. If somebody else saved first, your save is refused instead of overwriting them.",
    };
  }

  return {
    id: "conflictCheck",
    text: "Read-compare writes",
    tone: "warn",
    detail:
      "This provider cannot do conditional writes, so a conflict is caught by re-reading the note immediately before writing. A save by somebody else that lands in the gap between that read and the write can still be missed.",
  };
}

/**
 * Everything the strip shows, in reading order.
 *
 * The trailing three — `index`, `conflictCheck` and `storage` — are the facts
 * about *this context* rather than about the open note, which is why they sit
 * apart from the counts in the rendered bar.
 *
 * `index` leads that group and is deliberately **not** adjacent to `storage`.
 * The two describe different objects: the bucket is the customer's, and the
 * fast-search index is a copy in a database Supa Media runs. "R2 · notes-bucket · 62%
 * indexed" run together reads as 62% of the bucket, which is a claim about
 * somebody's own storage that nothing has measured — the exact species of
 * invention issue #25 was about.
 */
export function statusSegments(facts: StatusFacts): StatusSegment[] {
  const segments: StatusSegment[] = [];
  const { editor } = facts;

  /*
    First, before the counts, because they are facts about whether anything on
    this screen can reach the bucket at all — and because a person who has lost
    signal should not have to read past a word count to find that out.
  */
  if (facts.sync !== undefined) segments.push(...syncSegments(facts.sync));

  // Counts describe an open note. With nothing open they would be zeroes about
  // no file.
  if (editor.path !== null) {
    segments.push({
      id: "words",
      text: plural(countWords(editor.draft), "word", "words"),
      tone: "quiet",
      /*
        The note's key rides here as the tooltip and the accessible name, not as
        a drawn segment: the bar is prose now, and the key is what a person
        copies into another client, which the tooltip and screen reader still
        reach. `isolateForDisplay` is unchanged, so a hostile key stays contained.
      */
      detail: isolateForDisplay(editor.path),
    });
    /*
      NO CHARACTER COUNT.

      "61 words" and "390 characters" are the same fact told twice, and the
      second one is the one nobody asked for: a word count is how long a note
      is, and a UTF-16 code-unit count is a fact about an encoding that had to
      be explained in its own tooltip. Two segments of arithmetic beside the
      save claim is also what pushed the bar's leading group past the middle of
      a 1440pt window.

      `countUnits` went with it rather than staying as an exported counter
      nobody counts with: it was this segment's and only this segment's, and a
      helper kept "in case" is the dead code this repository asks to be
      removed. The arithmetic was never the interesting part — that a code-unit
      count is not a grapheme count was, and it was interesting *because* the
      label had to avoid claiming otherwise.

      The canvas's bar is `path … words · R2`, the save claim having gone
      to the top bar (`saveChip`).
    */
  }

  /*
    NO SAVE SEGMENT. It is `saveChip`, in the top bar, beside the bucket it is
    a claim about — see that function for why it left this row. The bar is the
    facts that are *measured* about the note and the context; whether the last
    keystroke has reached the bucket is the one thing here that changes while
    somebody types, and it was the one thing here nobody could see from the
    caret.
  */

  /*
    How much of this context is in the hosted index.

    Absent unless there is something honest to say — the label is `null` for a
    member (owner-only census), for a context with fast search off (no index,
    so no proportion of one), and before the status has answered. There is no
    placeholder: the segment is simply not there, which is the same treatment
    `storage` gets for a missing label one block down.

    `quiet` while it is progressing, because a backfill running is the
    ordinary case and a toned chip on it is a badge somebody clears by turning
    on a copy of their private notes. The one exception is a backfill that
    stopped: `failed` is the state with a Try again behind it in settings, and
    the strip saying so in the same tone as a word count would be hiding it.
  */
  if (facts.index !== undefined && facts.index !== null) {
    segments.push({
      id: "index",
      text: facts.index.label,
      // The tone arrives with the words. Deriving it here — matching on
      // "Stopped", say — would go quiet the day that copy is reworded, in the
      // direction where a failed backfill stops looking like one.
      tone: facts.index.tone,
      detail: facts.index.detail,
    });
  }

  const check = conflictCheckSegment(facts.conflictCheck ?? editor.conflictCheck);
  if (check) segments.push(check);

  if (facts.storageLabel !== null) {
    segments.push({
      id: "storage",
      text: facts.storageLabel,
      tone: "quiet",
      detail: "Your notes live in this bucket, which you own. Context is a tenant in it.",
    });
  }

  return segments;
}

/**
 * The connection and the queue, as segments — the strip's first two, and the
 * whole of what a phone is told about either.
 *
 * Its own function so the two surfaces that say these things cannot come to
 * say them differently: the strip at a pointer width (`statusSegments`) and the
 * phone's header pill and sheet (`compactSync`, `syncSheetSections`) all start
 * here, and the sentences themselves are `copy.ts`'s. A phone that composed its
 * own "Offline" would be a second opinion about when to say it — and the rule
 * that it is absent while the platform has not answered is exactly the kind of
 * thing a second opinion drops.
 */
export function syncSegments(sync: SyncFacts): StatusSegment[] {
  const segments: StatusSegment[] = [];
  const connection = connectionLine(sync);
  if (connection !== null) {
    segments.push({
      id: "connection",
      text: connection.text,
      tone: "warn",
      detail: connection.detail,
    });
  }
  const queue = queueLine(sync);
  if (queue !== null) {
    segments.push({ id: "queue", text: queue.text, tone: queue.tone, detail: queue.detail });
  }
  const older = sync.older ?? 0;
  if (older > 0 || sync.olderUnchecked === true) {
    segments.push({
      id: "older",
      text: sync.olderUnchecked === true ? COULDNT_CHECK : olderCount(older),
      tone: "warn",
      detail: sync.olderUnchecked === true ? CHECK_DETAIL : olderDetail(older),
    });
  }
  return segments;
}

/**
 * Whether the open note's own save claim is one a phone has to be shown.
 *
 * `warn` and `crit` only — `Queued`, `Cached copy`, `Conflict`, `Not saved`.
 * The quiet states (`Saving soon`, `Saving…`, `Saved`) are the ordinary case,
 * and on a phone the note already ends in a sentence that says them
 * (`NoteEditor`'s durability line). A chip that sits in a 390pt header for
 * every note ever opened is a chip people stop seeing, which is the argument
 * `connectionLine` makes about "Offline"; the loud four are the ones that
 * change what somebody should believe about the note in front of them.
 */
export function loudSave(chip: StatusSegment | null): StatusSegment | null {
  if (chip === null) return null;
  return chip.tone === "warn" || chip.tone === "crit" ? chip : null;
}

/** What the phone's header pill draws. */
export interface CompactSync {
  /** `crit` whenever anything in it is — a conflict outranks everything else. */
  tone: "warn" | "crit";
  /** The words on the pill: short, because it shares a row with two buttons. */
  text: string;
  /** Every fact the pill stands for, in full, for a screen reader. */
  label: string;
}

/**
 * The phone's header pill, or `null` when there is nothing to say.
 *
 * **A phone has no status strip** (`frame.ts` answers `statusBar: false` at
 * compact), so until this existed the three states `copy.ts` words — Offline,
 * "N notes waiting to sync", "N notes need you" — were drawn on no surface a
 * phone could see, and neither was the open note's `Queued` or `Cached copy`.
 * The owner's requirement was the plain one: it should be clear when notes are
 * not synced.
 *
 * Built from `syncSegments` and `saveChip`, never from counts of its own, so the
 * pill is absent in exactly the states the strip is silent in: online with an
 * empty queue, and — the one that matters — while the platform has not said
 * whether it is online at all. `null` is the common case and draws nothing.
 *
 * The text is the strip's own words where they fit and a count where they do
 * not. Offline with writes waiting reads `Offline · 3`, the 3 being every note
 * not yet in the bucket; online, the queue segment's sentence is short enough
 * to print as it is ("2 notes need you"). The label carries all of it in full,
 * and the sheet behind the pill carries the rest.
 */
export function compactSync(
  sync: SyncFacts | undefined,
  save: StatusSegment | null,
): CompactSync | null {
  const segments = sync === undefined ? [] : syncSegments(sync);
  const note = loudSave(save);
  if (segments.length === 0 && note === null) return null;

  const connection = segments.find((segment) => segment.id === "connection");
  const queue = segments.find((segment) => segment.id === "queue");
  const older = segments.find((segment) => segment.id === "older");
  const unsent =
    sync === undefined ? 0 : sync.counts.pending + sync.counts.conflicted + sync.counts.rejected;

  const parts: string[] = [];
  if (connection !== undefined) {
    parts.push(unsent > 0 ? `${connection.text} · ${group(unsent)}` : connection.text);
  } else if (older !== undefined && queue?.tone !== "crit") {
    parts.push(older.text);
  } else if (queue !== undefined) {
    parts.push(queue.text);
  }
  if (note !== null) parts.push(note.text);

  const all = [...segments, ...(note === null ? [] : [note])];
  const tone = all.some((segment) => segment.tone === "crit") ? "crit" : "warn";
  /*
    "This note" is said, because "Queued" beside "3 notes waiting to sync" is
    ambiguous about which note is queued — sighted people have the pill's
    position to tell them, and a screen reader has only the words.
  */
  const label = [
    ...segments.map((segment) => segment.text),
    ...(note === null ? [] : [`This note: ${note.text}`]),
  ].join(". ");

  return { tone, text: parts.join(" · "), label };
}

/** One block of the phone's sync sheet. */
export interface SyncSheetSection {
  id: "connection" | "stuck" | "waiting" | "older" | "note" | "mirror";
  text: string;
  /** `quiet` only for `mirror` — a whole mirror is a fact, never a warning. */
  tone: "quiet" | "warn" | "crit";
  detail: string;
  /** The notes this block is about, each one a row that opens it. */
  paths: readonly string[];
}

/**
 * What the sheet behind the phone's pill says, in the order it says it.
 *
 * The strip names at most three stuck notes in a sentence (`copy.ts`'s
 * `namesOf`), because it is one line in a fixed-height bar. A sheet is not, so
 * every note is a row a person can press to open — and opening is how a
 * waiting note is checked and a stuck one is answered. The sentences are still
 * `queueLine`'s, asked twice:
 *
 *  - once as it stands, which answers the crit block when anything is stuck;
 *  - once with only the pending count, which answers the waiting block. The
 *    strip never needs that second sentence, because a conflict outranks it on
 *    a single line; a sheet has room for both and must not drop the notes that
 *    are merely waiting just because one is stuck.
 *
 * `stuckPaths` is left off both calls: the rows are the names, and a sentence
 * listing three of them above a list of all of them says them twice.
 */
export function syncSheetSections(
  sync: SyncFacts | undefined,
  pending: { queued: readonly string[]; conflicted: readonly string[] },
  save: StatusSegment | null,
): SyncSheetSection[] {
  const sections: SyncSheetSection[] = [];
  if (sync !== undefined) {
    const connection = connectionLine(sync);
    if (connection !== null) {
      sections.push({ id: "connection", tone: "warn", paths: [], ...connection });
    }
    const unnamed = { ...sync, stuckPaths: undefined };
    const stuck = queueLine(unnamed);
    if (stuck !== null && stuck.tone === "crit") {
      sections.push({
        id: "stuck",
        tone: "crit",
        text: stuck.text,
        detail: stuck.detail,
        paths: pending.conflicted,
      });
    }
    const waiting = queueLine({
      ...unnamed,
      counts: { pending: sync.counts.pending, conflicted: 0, rejected: 0 },
    });
    if (waiting !== null) {
      sections.push({
        id: "waiting",
        tone: "warn",
        text: waiting.text,
        detail: waiting.detail,
        paths: pending.queued,
      });
    }
    const older = sync.older ?? 0;
    if (older > 0 || sync.olderUnchecked === true) {
      sections.push({
        id: "older",
        tone: "warn",
        text: sync.olderUnchecked === true ? COULDNT_CHECK : olderCount(older),
        detail: sync.olderUnchecked === true ? CHECK_DETAIL : olderDetail(older),
        paths: [],
      });
    }
  }
  const note = loudSave(save);
  if (note !== null) {
    sections.push({
      id: "note",
      tone: note.tone === "crit" ? "crit" : "warn",
      text: `This note: ${note.text}`,
      // `Cached copy`'s detail is where its age lives ("read 3 hours ago"),
      // and a phone has no tooltip — the sheet is the only place it is said.
      detail: note.detail ?? "",
      paths: [],
    });
  }
  return sections;
}

/** The ids rendered against the trailing edge of the bar. */
export const TRAILING_SEGMENTS: ReadonlyArray<StatusSegment["id"]> = [
  "index",
  "conflictCheck",
  "storage",
];
