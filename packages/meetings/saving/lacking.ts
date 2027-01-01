import { TRANSCRIPT_CAVEAT, TRANSCRIPT_PLACEHOLDER } from "../src/note.js";
import { mergeSegments } from "../src/transcript.js";
import type { MeetingSession } from "../src/protocol.js";

const TURN = /^\*\*\[[\d:]+\].*?\*\* — (.+)$/;
const plain = (words: string) => words.replace(/\s+/g, " ").trim();

/** The words of a transcript as the app wrote it, or `null` when it holds a line the app never writes. */
function wordsOf(transcript: string): string | null {
  const turns: string[] = [];
  let marks = false;
  let caveat = false;
  for (const line of transcript.split("\n")) {
    const words = TURN.exec(line)?.[1];
    if (words !== undefined) turns.push(`${plain(words)} `);
    else if (line === TRANSCRIPT_CAVEAT) caveat = true;
    else if (line === TRANSCRIPT_PLACEHOLDER || line.startsWith("> [!flag] ")) marks = true;
    else if (line.trim() !== "") return null;
  }
  // With no words the app writes its placeholder or the flags alone. Its caveat goes only with words, so there, or in an
  // empty section, they were taken out.
  return turns.length > 0 || (marks && !caveat) ? turns.join("") : null;
}

/**
 * The phrases a finished transcript was written without, by id, when leaving out whole phrases is all that separates it
 * from this device's. `null` when it isn't: somebody changed the words, and nobody can say which phrases are missing.
 *
 * `known` are phrases the note once had. Where the same words were said twice, the one it never had is the one missing,
 * and a known one that is gone was taken out by somebody, so it is not named.
 *
 * Read as one run of words, because appended saves split a turn where one write would not. How many letters are missing
 * is known from the start, so the few ways of leaving phrases out are followed side by side.
 */
export function lacking(transcript: string, session: Pick<MeetingSession, "transcript">, known: readonly string[] = []): string[] | null {
  const said = wordsOf(transcript);
  if (said === null) return null;
  const had = new Set(known);
  const rows = mergeSegments(session.transcript, []).map(({ id, text }) => ({ id, text: `${plain(text)} ` }));
  const spare = rows.reduce((sum, { text }) => sum + text.length, 0) - said.length;
  interface Left { id: string; before: Left | null }
  interface Way { taken: number; left: Left | null }
  /** By letters left out so far: the way that leaves out fewest known phrases, and which it left out. */
  let ways = new Map<number, Way>([[0, { taken: 0, left: null }]]);
  let read = 0;
  for (const { id, text } of rows) {
    const next = new Map<number, Way>();
    for (const [out, way] of ways) if (said.startsWith(text, read - out)) next.set(out, way);
    for (const [out, way] of ways) {
      const more = out + text.length;
      const taken = way.taken + (had.has(id) ? 1 : 0);
      // As good either way, said is preferred to left out.
      if (more <= spare && taken < (next.get(more)?.taken ?? Infinity)) next.set(more, { taken, left: { id, before: way.left } });
    }
    ways = next;
    read += text.length;
  }
  const way = ways.get(spare);
  if (way === undefined) return null;
  const ids: string[] = [];
  for (let left = way.left; left; left = left.before) if (!had.has(left.id)) ids.unshift(left.id);
  return ids;
}
