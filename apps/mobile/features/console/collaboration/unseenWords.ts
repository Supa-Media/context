import * as Y from "yjs";
import { answerEdits, typedEdits } from "./answerEdits";
import { applyTextEdits, textEdits, type TextEdit } from "./textEdits";

/**
 * Both edits of `from`, merged as two people's would be: what `kept` holds and
 * what `typed` holds. Put in at one place, the kept words come first, unless
 * `typedFirst`: then `typed` goes on from the words before it, and the kept
 * ones are somebody else's, which would split them. `gained` turns the typed
 * text into the merged one, and says so by who put words in, not by the texts.
 */
export function mergeTyping(from: string, kept: string | TextEdit[], typed: string | TextEdit[], typedFirst = false): { text: string; gained: TextEdit[] } {
  const base = new Y.Doc();
  const mine = new Y.Doc();
  const theirs = new Y.Doc();
  // Fixed ids, so words put in at one place always land in the order they were typed.
  base.clientID = 1;
  mine.clientID = typedFirst ? 3 : 2;
  theirs.clientID = typedFirst ? 2 : 3;
  try {
    base.getText("note").insert(0, from);
    const start = Y.encodeStateAsUpdate(base);
    Y.applyUpdate(mine, start);
    Y.applyUpdate(theirs, start);
    applyTextEdits(mine.getText("note"), typeof kept === "string" ? textEdits(from, kept) : kept);
    applyTextEdits(theirs.getText("note"), typeof typed === "string" ? textEdits(from, typed) : typed);
    const gained: TextEdit[] = [];
    theirs.getText("note").observe((event) => {
      let at = 0;
      for (const part of event.delta) {
        if (part.delete !== undefined) gained.push({ kind: "delete", at, count: part.delete });
        else if (typeof part.insert === "string") {
          gained.push({ kind: "insert", at, text: part.insert });
          at += part.insert.length;
        } else at += part.retain ?? 0;
      }
    });
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine));
    return { text: theirs.getText("note").toString(), gained };
  } finally {
    base.destroy();
    mine.destroy();
    theirs.destroy();
  }
}

/** A kept draft with what was typed since the editor's own text put in; what was sent of it stays as it went. */
export function goOnFrom<D extends { desired: string }>(kept: D, typed: { from: string; text: string }): D {
  return { ...kept, desired: mergeTyping(typed.from, kept.desired, typed.text, true).text };
}

/**
 * Where a caret at `at` is once `edits` are made. Words put in right at it go
 * after it, unless `passes`: then they are its own person's, and it follows them.
 */
export function movedPlace(at: number, edits: readonly TextEdit[], passes = false): number {
  let place = at;
  for (const edit of edits) {
    if (edit.kind === "insert") place += edit.at < place || (passes && edit.at === place) ? edit.text.length : 0;
    else place -= Math.max(0, Math.min(edit.count, place - edit.at));
  }
  return place;
}

/** The place `movedPlace` took to `at`. */
function movedBack(at: number, edits: readonly TextEdit[]): number {
  let place = at;
  for (const edit of [...edits].reverse()) {
    if (edit.kind === "delete") place += edit.at < place ? edit.count : 0;
    else place = place <= edit.at ? place : Math.max(edit.at, place - edit.text.length);
  }
  return place;
}

/** Merges a screen can still be behind on. */
const MERGES_KEPT = 8;

/** How much of the note lies between the first and the last place two texts differ. */
function apartBy(a: string, b: string): number {
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return Math.max(a.length, b.length) - head - tail;
}

/**
 * Keeps typing from replacing words that are not on screen.
 *
 * An editor without the shared document hands over the whole text it shows. If
 * that lacks words already kept here (SUPA-368), or words somebody else saved
 * while a draft was on its way, storing it as it is would delete them, so the
 * edit is merged into them instead.
 *
 * `behind` is the editor's own text while it lacks any of those words. It goes
 * on sending that text, one edit further each time, until it draws the merged
 * one, and which of the two an edit was made on is told by which it is nearer
 * to: what the app last asked the editor to show can be ahead of what it shows.
 */
export class UnseenWords {
  /** What to keep, as this editor last left it. */
  private mine: string | null = null;
  private behind: string | null = null;
  /** All it lacks is somebody else's, so typing at the same place goes on from this person's own words. */
  private lacksTheirs = false;
  /** Texts handed to the editor that it had not typed: what it held, and what turned that into each. */
  private merged: { held: string; text: string; gained: TextEdit[] }[] = [];

  /**
   * Where the caret at `at` belongs when the editor showing `shown` draws
   * `next`, or `null` when `next` is no merge of what it held. Told by who put
   * each word in: from the texts, somebody else's sentence after this
   * person's reads just as well as one put in the middle of it, and the rest
   * of this person's sentence was typed after theirs (SUPA-368).
   */
  readonly placeOf = (shown: string, next: string, at: number): number | null => {
    const newestFirst = [...this.merged].reverse();
    const to = newestFirst.find((merge) => merge.text === next);
    if (to === undefined) return null;
    const drawn = newestFirst.find((merge) => merge.text === shown);
    const held = drawn === undefined ? shown : drawn.held;
    const own = drawn === undefined ? at : movedBack(at, drawn.gained);
    return movedPlace(movedPlace(own, textEdits(held, to.held), true), to.gained);
  };

  /** The editor holds this text: typed there, or handed over by it. */
  shows(text: string): void {
    this.mine = text;
    this.behind = null;
    this.merged = [];
  }

  /** The note is `kept` from now on, and the editor goes on showing `screen` until it next draws. */
  leaves(screen: string | undefined, kept: string): void {
    if (this.behind !== null || screen === undefined || screen === kept) return;
    this.mine = kept;
    this.behind = screen;
    this.lacksTheirs = true;
    this.remember(screen, kept, textEdits(screen, kept));
  }

  /** What the editor held when `text` was put together from it, or `undefined` when it was no merge. */
  readonly heldFor = (text: string): string | undefined => [...this.merged].reverse().find((merge) => merge.text === text)?.held;

  /** What to keep, now that the editor holding `screen` has become `typed` over the words `kept`. */
  over(kept: string, screen: string | undefined, typed: string): string {
    if (this.behind !== null) return this.catchUp(kept, screen === kept, typed);
    if (
      screen === undefined || screen === kept || this.mine === kept ||
      // Every kept word is in what was typed, so there is nothing to put back.
      textEdits(kept, typed).every((edit) => edit.kind === "insert")
    ) {
      this.shows(typed);
      return typed;
    }
    return this.merge(screen, kept, typed);
  }

  /** The same, once the note is shared: only an editor still behind can lack anything. */
  overShared(shared: string, typed: string): string {
    return this.behind === null ? typed : this.catchUp(shared, true, typed);
  }

  /**
   * The server answered `sent` with `answer`, which holds what anybody else
   * saved meanwhile, while the words kept here had become `now`. What to keep:
   * all of it, what was typed since next to the words it goes on from.
   * `shared` is the document the answer came with, once it has been applied,
   * and `baseline` the version `sent` was typed on. `missing`: the server had not
   * put `sent` in, so it has to go again, once (`again`).
   */
  answered({ baseline, sent, answer, now, shared, again = false }: {
    baseline: string; sent: string; answer: string; now: string; shared: Y.Text; again?: boolean;
  }): { all: string; missing: boolean } {
    const theirs = shared.toString() === answer ? answerEdits(baseline, sent, shared, again)
      : { from: sent, edits: textEdits(sent, answer), after: new Set<number>(), missing: false };
    const { text: all, gained } = mergeTyping(theirs.from, theirs.edits, typedEdits(theirs.from, now, theirs.after), true);
    const last = this.merged.at(-1);
    if (this.behind !== null && last?.text === now) this.remember(last.held, all, [...last.gained, ...gained]);
    if (all !== now && this.behind === null) {
      this.behind = now;
      this.lacksTheirs = true;
      this.remember(now, all, gained);
    }
    this.mine = all;
    return { all, missing: theirs.missing };
  }

  private catchUp(kept: string, asked: boolean, typed: string): string {
    const drawn = apartBy(kept, typed);
    const stale = apartBy(this.behind!, typed);
    if (asked ? drawn <= stale : drawn < stale) {
      this.shows(typed);
      return typed;
    }
    return this.merge(this.behind!, kept, typed);
  }

  private merge(from: string, kept: string, typed: string): string {
    if (this.behind === null) this.lacksTheirs = false;
    // What the editor lacks is known from the merge before, where there was one: the texts alone can be read two ways.
    const last = this.merged.at(-1);
    const lacks = last?.held === from && last.text === kept ? last.gained : kept;
    const { text, gained } = mergeTyping(from, lacks, typed, this.lacksTheirs);
    this.mine = text;
    this.behind = typed;
    this.remember(typed, text, gained);
    return text;
  }

  private remember(held: string, text: string, gained: TextEdit[]): void {
    this.merged = [...this.merged, { held, text, gained }].slice(-MERGES_KEPT);
  }
}
