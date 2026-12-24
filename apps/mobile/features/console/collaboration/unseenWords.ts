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

/**
 * Keeps typing from replacing saved words that are not on screen.
 *
 * An offline draft is stored as the whole text on screen. If the editor is
 * showing something other than the words already kept, storing that text would
 * erase them for good (SUPA-368), so the edit is merged into them instead.
 *
 * `screen` is what the editor showed as the edit was made. It can lag the
 * draft by a render, so text this editor typed itself is known by `mine`
 * rather than by `screen`; and after a merge the editor goes on sending the
 * unmerged text until it draws the merged one, so each of those edits is
 * merged again from the same starting point.
 */
export class UnseenWords {
  private mine: string | null = null;
  private apart: { screen: string; kept: string } | null = null;

  /** The editor holds this text: typed there, or handed over by it. */
  shows(text: string): void {
    this.mine = text;
    this.apart = null;
  }

  /** What to keep, now that the editor holding `screen` has become `typed` over the words `kept`. */
  over(kept: string, screen: string | undefined, typed: string): string {
    const drawn = this.apart === null
      ? screen === undefined || screen === kept || this.mine === kept ||
        // Every kept word is in what was typed, so there is nothing to put back.
        textEdits(kept, typed).every((edit) => edit.kind === "insert")
      : screen === this.mine;
    if (drawn) {
      this.shows(typed);
      return typed;
    }
    this.apart ??= { screen: screen!, kept };
    this.mine = mergeTyping(this.apart.screen, this.apart.kept, typed);
    return this.mine;
  }
}
