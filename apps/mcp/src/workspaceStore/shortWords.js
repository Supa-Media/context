/** The longest line kept of what somebody wrote, where nobody asks for another length. */
export const SHORT_WORDS = 240;

/** Words somebody wrote as one short line: spaces folded, cut at `max` on a word with an ellipsis. */
export function shortWords(words, max = SHORT_WORDS) {
  const flat = String(words ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}…`;
}
