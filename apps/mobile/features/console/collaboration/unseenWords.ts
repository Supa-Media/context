import * as Y from "yjs";
import { applyTextDiff, textEdits } from "./textEdits";

/** Both edits of `from`, merged as two people's would be: what `kept` holds and what `typed` holds. */
export function mergeTyping(from: string, kept: string, typed: string): string {
  const base = new Y.Doc();
  const mine = new Y.Doc();
  const theirs = new Y.Doc();
  // Fixed ids, so words put in at one place always land in the order they were typed.
  base.clientID = 1;
  mine.clientID = 2;
  theirs.clientID = 3;
  try {
    base.getText("note").insert(0, from);
    const start = Y.encodeStateAsUpdate(base);
    Y.applyUpdate(mine, start);
    Y.applyUpdate(theirs, start);
    applyTextDiff(mine.getText("note"), from, kept);
    applyTextDiff(theirs.getText("note"), from, typed);
    Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs));
    return mine.getText("note").toString();
  } finally {
    base.destroy();
    mine.destroy();
    theirs.destroy();
  }
}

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

  /** The editor holds this text: typed there, or handed over by it. */
  shows(text: string): void {
    this.mine = text;
    this.behind = null;
  }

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
   * all of it.
   */
  answered(sent: string, answer: string, now: string): string {
    const all = now === sent ? answer : mergeTyping(sent, answer, now);
    if (all !== now) this.behind ??= now;
    this.mine = all;
    return all;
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
    this.mine = mergeTyping(from, kept, typed);
    this.behind = typed;
    return this.mine;
  }
}
