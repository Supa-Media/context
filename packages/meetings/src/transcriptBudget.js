/**
 * How much transcript one request may carry.
 *
 * A budget rather than a token count because this file does not know the model,
 * and characters are the one unit every tokenizer agrees exists. Roughly forty
 * minutes of speech; longer meetings get the head and the tail, which is where
 * the framing and the decisions are.
 */
export const DEFAULT_TRANSCRIPT_BUDGET = 24000;

/** Room reserved for the elision marker, which cannot be sized before it exists. */
const ELISION_RESERVE = 64;

/**
 * Trim to a budget, keeping the start and the end and saying so.
 *
 * Silent truncation would be the bug here: a model handed a transcript that
 * stops mid-sentence writes a summary of a meeting that ended early, and
 * nothing downstream would ever know.
 *
 * @param {string} text
 * @param {number} [budgetChars]
 * @returns {string}
 */
export function budgetTranscript(text, budgetChars = DEFAULT_TRANSCRIPT_BUDGET) {
  const body = String(text ?? "");
  const budget = Number.isFinite(budgetChars) && budgetChars > ELISION_RESERVE * 2 ? Math.floor(budgetChars) : DEFAULT_TRANSCRIPT_BUDGET;
  if (body.length <= budget) return body;

  const room = budget - ELISION_RESERVE;
  const headRoom = Math.floor(room * 0.6);
  const tailRoom = room - headRoom;

  // Cut on a line boundary where one is close, so neither end starts or stops
  // mid-turn.
  let head = body.slice(0, headRoom);
  const headBreak = head.lastIndexOf("\n");
  if (headBreak > headRoom * 0.5) head = head.slice(0, headBreak);

  let tail = body.slice(body.length - tailRoom);
  const tailBreak = tail.indexOf("\n");
  if (tailBreak !== -1 && tailBreak < tailRoom * 0.5) tail = tail.slice(tailBreak + 1);

  const elided = body.length - head.length - tail.length;
  return `${head}\n\n… [${elided} characters of transcript elided] …\n\n${tail}`;
}
