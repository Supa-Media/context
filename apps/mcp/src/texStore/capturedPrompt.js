/**
 * THE PROMPT WORDS TEX KEEPS IN A DEVELOPER'S OWN 1:1 CHAT, AND WHO READS THEM.
 *
 * A `reply` entry's `timing.rounds[].capture` is `{ until, words, over? }`: the whole prompt of that round, up to 96,000
 * characters a turn, kept to debug a turn and only until `until`, 30 days on (Privacy & Security, 2026-12-16). Two
 * reads show it, while it is in date (`datedCaptures`), both only for Tex's own code, which answers a developer's
 * `tex_dev` with `full: true`: `tex_ledger` (the session's own chat) and `tex_lab_ledger` (a chat its people shared
 * with developers). Every other read that hands back whole entries leaves it out, in date or not (`withoutCaptures`):
 * the history files, the Tex page, Download as folders, and what is handed to Tex's Worker to render or replay.
 *
 * These change what a read answers, never the stored row. Copies between a person's own objects (`merge.js`) are not
 * reads and stay exact.
 */

/** `entry` with each round's capture replaced by `change(capture)`, or removed when that is undefined; else as it is. */
function mapCaptures(entry, change) {
  const rounds = entry?.timing?.rounds;
  if (!Array.isArray(rounds) || !rounds.some((round) => round?.capture !== undefined)) return entry;
  return {
    ...entry,
    timing: {
      ...entry.timing,
      rounds: rounds.map((round) => {
        if (round?.capture === undefined) return round;
        const { capture, ...rest } = round;
        const kept = change(capture);
        return kept === undefined ? rest : { ...rest, capture: kept };
      }),
    },
  };
}

const mapAnswer = (answer, fn) => (Array.isArray(answer?.entries) ? { ...answer, entries: answer.entries.map(fn) } : answer);

/** A ledger read's answer with no captured prompt in any entry. */
export function withoutCaptures(answer) {
  return mapAnswer(answer, (entry) => mapCaptures(entry, () => undefined));
}

/** A ledger read's answer with a capture's words only before its date; after it, or with no date, `words` is empty. */
export function datedCaptures(answer, now = Date.now()) {
  const inDate = (capture) => Number.isFinite(capture?.until) && now < capture.until;
  return mapAnswer(answer, (entry) => mapCaptures(entry, (capture) => (inDate(capture) ? capture : { ...(capture ?? {}), words: {} })));
}
