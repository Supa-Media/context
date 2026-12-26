import * as Y from "yjs";
import { textEdits, type TextEdit } from "./textEdits";

/**
 * Which words in the server's answer are somebody else's.
 *
 * Two people typing at one spot leave text that can be read two ways: "Call
 * OlaCall" is "Call" with " OlaCall" after it as much as it is "Call Ola" with
 * "Call" after it. Read the wrong way, what this person typed next lands inside
 * the other's sentence. The shared document says who put in each piece, so the
 * pieces are left whole.
 */

/** A piece of the document, as it was put in; one taken out since keeps only its length, and whether it can be this person's. */
type Piece = { text: string } | { gone: number; mayBeMine: boolean };

/**
 * `added` is how many letters this person's words are. The server puts a send
 * in under a name used for nothing else, so what was taken out can only have
 * been theirs if all that its writer ever put in is no longer than that.
 */
function pieces(text: Y.Text, added: number): Piece[] {
  const found: Piece[] = [];
  const wrote = new Map<number, number>();
  for (let item = text._start; item !== null; item = item.right) wrote.set(item.id.client, (wrote.get(item.id.client) ?? 0) + item.length);
  for (let item = text._start; item !== null; item = item.right) {
    if (item.deleted) found.push({ gone: item.length, mayBeMine: wrote.get(item.id.client)! <= added });
    else if (item.content instanceof Y.ContentString) found.push({ text: item.content.str });
  }
  return found;
}

const sizeOf = (piece: Piece): number => ("gone" in piece ? piece.gone : piece.text.length);

/**
 * One piece, read: how much of it, from its start, was there before (somebody
 * can go on from words of theirs, and the two are one piece), and whether the
 * rest is this person's.
 */
interface Reading { before: number; mine: boolean }

/** The steps a search may take: past them it says so, which is not the same as finding nothing. */
const mostSteps = (parts: Piece[]): number => 50_000 + 4 * parts.length;

/**
 * A reading of every piece in which what was there before is `baseline`, and
 * that with this person's own whole pieces is `sent`: `sent` was put in.
 * With `sent` undefined, only `baseline` has to be there. Every way of
 * reading the pieces is tried, so "none" means there is none; "gave up" means
 * nothing at all.
 */
function read(parts: Piece[], baseline: string, sent?: string): Reading[] | "none" | "gave up" {
  const failed = new Set<string>();
  // How much the pieces from each one on hold: a place in the texts they can't reach the end from is not tried.
  const rest = new Array<number>(parts.length + 1).fill(0);
  for (let index = parts.length - 1; index >= 0; index -= 1) rest[index] = rest[index + 1]! + sizeOf(parts[index]!);
  const chosen: Reading[] = [];
  // Where in `baseline` and `sent` each piece starts, and what is still to try for it, most likely last.
  const at: [number, number][] = [[0, 0]];
  const choices: Reading[][] = [];
  let steps = 0;
  while (true) {
    const index = chosen.length;
    const [inBase, inSent] = at[index]!;
    if (index === parts.length && inBase === baseline.length && (sent === undefined || inSent === sent.length)) return chosen;
    const key = `${index}:${inBase}:${inSent}`;
    if (choices.length === index) {
      steps += 1;
      if (steps > mostSteps(parts)) return "gave up";
      choices.push(index === parts.length || failed.has(key) ? [] : readings(parts[index]!, baseline, inBase, sent, inSent, rest[index + 1]!));
    }
    const next = choices[index]!.pop();
    if (next !== undefined) {
      chosen.push(next);
      const held = next.mine ? sizeOf(parts[index]!) : next.before;
      at.push([inBase + next.before, sent === undefined ? 0 : inSent + held]);
      continue;
    }
    failed.add(key);
    choices.pop();
    if (index === 0) return "none";
    chosen.pop();
    at.pop();
  }
}

/** Whether a text can't be cut here, in the middle of one character. */
const insideCharacter = (text: string, at: number): boolean => /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(at - 1, at + 1));

/**
 * The ways to read one piece, most likely last: all of it there before, then
 * all of it new, then only its start there before. `rest` is what the pieces
 * after it hold. A way that leaves more of either text than that is left out,
 * so one long piece has few places to be split, not one for every letter.
 */
function readings(piece: Piece, baseline: string, inBase: number, sent: string | undefined, inSent: number, rest: number): Reading[] {
  const size = sizeOf(piece);
  const most = Math.min(size, baseline.length - inBase);
  // One taken out was in both texts, if it was there when this person saw the note.
  const letter = (at: number) => ("gone" in piece ? baseline[inBase + at] : piece.text[at]);
  let same = 0;
  while (same < most && letter(same) === baseline[inBase + same] && (sent === undefined || letter(same) === sent[inSent + same])) same += 1;
  const mayBeMine = sent !== undefined && ("gone" in piece ? piece.mayBeMine && inSent + size <= sent.length : sent.startsWith(piece.text, inSent));
  const found: Reading[] = [];
  const add = (before: number) => {
    if (baseline.length - inBase - before > rest) return;
    const left = sent === undefined ? 0 : sent.length - inSent;
    const ways = [{ before, mine: false }, { before, mine: true }].filter(({ mine }) => (mine ? mayBeMine && before < size && left - size <= rest : left - before <= rest));
    // Words still there that can be this person's most likely are; ones taken out are somebody else's first.
    found.push(...("gone" in piece ? ways.reverse() : ways));
  };
  for (let before = Math.max(1, baseline.length - inBase - rest); before <= same && before < size; before += 1) {
    if ("gone" in piece || !insideCharacter(piece.text, before)) add(before);
  }
  add(0);
  if (same === size) add(size);
  return found;
}

/** What a reading leaves to somebody else, as edits of the text the rest makes up, and where that text has this person's pieces end. */
function theirsIn(parts: Piece[], reading: Reading[]): { edits: TextEdit[]; after: Set<number> } {
  const edits: TextEdit[] = [];
  const after = new Set<number>();
  let at = 0;
  let held = 0;
  parts.forEach((piece, index) => {
    const { before, mine } = reading[index]!;
    if ("gone" in piece) {
      const lost = mine ? piece.gone : before;
      held += lost;
      if (lost > 0) edits.push({ kind: "delete", at, count: lost });
      return;
    }
    const { text } = piece;
    const kept = mine ? text.length : before;
    held += kept;
    if (mine) after.add(held);
    if (kept < text.length) edits.push({ kind: "insert", at: at + kept, text: text.slice(kept) });
    at += text.length;
  });
  return { edits, after };
}

const onlyAdds = (from: string, to: string): boolean => textEdits(from, to).every((edit) => edit.kind === "insert");

/**
 * What the answer holds that this person's words lack, as edits of `from`:
 * `sent`, or `baseline` (the version `sent` was typed on) when `sent` was
 * never put in (`missing`). The server takes a text the note already holds
 * every letter of for one that landed before, so "Call" sent beside somebody's
 * "Call Ann" is answered as saved with only theirs there. `after` is where in
 * `sent` theirs can follow words of this person's.
 *
 * Words wrongly called missing are put in twice, so that is said only when no
 * reading of the pieces has them there, and never of a send that already went
 * again for it (`again`).
 */
export function answerEdits(baseline: string, sent: string, answer: Y.Text, again: boolean): { from: string; edits: TextEdit[]; after: Set<number>; missing: boolean } {
  const all = pieces(answer, sent.length - baseline.length);
  const shown = all.filter((piece) => !("gone" in piece));
  // What was taken out is looked at only when the words still there don't settle it.
  const seen = read(shown, baseline, sent);
  if (typeof seen !== "string") return { from: sent, ...theirsIn(shown, seen), missing: false };
  const landed = read(all, baseline, sent);
  if (typeof landed !== "string") return { from: sent, ...theirsIn(all, landed), missing: false };
  const text = answer.toString();
  if (seen === "none" && landed === "none" && !again && sent !== baseline && onlyAdds(baseline, sent) && onlyAdds(sent, text)) {
    const before = read(shown, baseline);
    if (typeof before !== "string") return { from: baseline, edits: theirsIn(shown, before).edits, after: new Set(), missing: true };
  }
  // This person took something out too: the pieces of `sent` alone, or else the texts.
  const held = read(shown, sent);
  return { from: sent, edits: typeof held === "string" ? textEdits(sent, text) : theirsIn(shown, held).edits, after: new Set(), missing: false };
}

/**
 * What was typed since `from`, going on from this person's own words (`after`)
 * where it can be read so: "Call Bob" on a line above "Call me" is as much
 * "Bob, Call" typed inside that line, which would leave somebody else's words
 * in the middle of it.
 */
export function typedEdits(from: string, now: string, after: ReadonlySet<number>): TextEdit[] {
  const edits = textEdits(from, now);
  const [typed] = edits;
  if (edits.length !== 1 || typed?.kind !== "insert") return edits;
  let { at, text } = typed;
  while (!after.has(at)) {
    if (at === 0 || from[at - 1] !== text[text.length - 1]) return edits;
    text = from[at - 1] + text.slice(0, -1);
    at -= 1;
  }
  return [{ kind: "insert", at, text }];
}
