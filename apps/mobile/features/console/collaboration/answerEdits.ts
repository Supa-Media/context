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

/** A search of the pieces gives up here: past it the texts alone decide. */
const MOST_STEPS = 50_000;

/** The document's visible text, in the pieces it was put in by. */
function pieces(text: Y.Text): string[] {
  const found: string[] = [];
  for (let item = text._start; item !== null; item = item.right) {
    if (!item.deleted && item.content instanceof Y.ContentString) found.push(item.content.str);
  }
  return found;
}

/**
 * How much of each piece, from its start, makes up `sent`; `null` when no
 * choice does. A whole piece is tried first, then none of it, then its start
 * alone (somebody going on from words of theirs that were there before), unless `wholeOnly`.
 */
function heldOf(parts: string[], sent: string, wholeOnly = false): number[] | null {
  const failed = new Set<string>();
  const held: number[] = [];
  const at: number[] = [0];
  // What is still to try for each piece, most likely last.
  const choices: number[][] = [];
  let steps = 0;
  while (true) {
    const index = held.length;
    const from = at[index]!;
    if (index === parts.length && from === sent.length) return held;
    if (choices.length === index) {
      steps += 1;
      if (steps > MOST_STEPS) return null;
      choices.push(index === parts.length || failed.has(`${index}:${from}`) ? [] : choicesFor(parts[index]!, sent, from, wholeOnly));
    }
    const next = choices[index]!.pop();
    if (next !== undefined) {
      held.push(next);
      at.push(from + next);
      continue;
    }
    failed.add(`${index}:${from}`);
    choices.pop();
    if (index === 0) return null;
    held.pop();
    at.pop();
  }
}

function choicesFor(part: string, sent: string, from: number, wholeOnly: boolean): number[] {
  let same = 0;
  while (same < part.length && from + same < sent.length && part[same] === sent[from + same]) same += 1;
  const some: number[] = [];
  for (let count = 1; !wholeOnly && count < part.length && count <= same; count += 1) some.push(count);
  return same === part.length ? [...some, 0, part.length] : [...some, 0];
}

/** What is left of each piece once `held` of it is taken, as edits of the text the held parts make up. */
function restOf(parts: string[], held: number[]): TextEdit[] {
  const edits: TextEdit[] = [];
  let at = 0;
  parts.forEach((part, index) => {
    const rest = part.slice(held[index]!);
    if (rest !== "") edits.push({ kind: "insert", at: at + held[index]!, text: rest });
    at += part.length;
  });
  return edits;
}

/** Where in the text the held parts make up a new one of them ends: every second part is new. */
function endsOf(parts: string[], held: number[]): Set<number> {
  const ends = new Set<number>();
  let at = 0;
  parts.forEach((part, index) => {
    at += held[index]!;
    if (index % 2 === 1 && part !== "" && held[index] === part.length) ends.add(at);
  });
  return ends;
}

/**
 * What the answer holds that this person's words lack, as edits of `from`:
 * `sent`, or `baseline` (the version `sent` was typed on) when `sent` was
 * never put in. The server takes a text the note already holds every letter of
 * for one that landed before, so "Call" sent beside somebody's "Call Ann" is
 * answered as saved with only theirs there. `after` is where in `sent` theirs
 * follow words of this person's.
 */
export function answerEdits(baseline: string, sent: string, answer: Y.Text): { from: string; edits: TextEdit[]; after: Set<number> } {
  const whole = pieces(answer);
  const before = heldOf(whole, baseline);
  if (before !== null) {
    // Nobody's new words are cut: a piece is what was there before, or new, and new ones are this person's or not.
    const parts = whole.flatMap((part, index) => [part.slice(0, before[index]!), part.slice(before[index]!)]);
    const held = heldOf(parts, sent, true);
    if (held !== null) return { from: sent, edits: restOf(parts, held), after: endsOf(parts, held) };
    if (textEdits(sent, answer.toString()).every((edit) => edit.kind === "insert")) return { from: baseline, edits: restOf(whole, before), after: new Set() };
  }
  const held = heldOf(whole, sent);
  return { from: sent, edits: held === null ? textEdits(sent, answer.toString()) : restOf(whole, held), after: new Set() };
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
