/**
 * The language a meeting has been in so far, learned from the pieces the cloud
 * engine was sure about. Nobody sets it, and it is sent only as a fallback for
 * a piece the engine is unsure of
 * (`docs/decisions/meetings/meeting-language.md`).
 *
 * In memory only. After a restart a meeting is learned again. A server that
 * says no language is never sent one, so an older server sees what it always did.
 */

/** Sure pieces of one language before it counts as the meeting's. */
const ENOUGH_PIECES = 2;
/** Meetings remembered at once; recovery can work through several. */
const MEETINGS_KEPT = 8;

const heard = new Map<string, Map<string, number>>();

/** `chunkIdFor` ends in the piece's number; what comes before it is the recording. */
function recordingOf(chunkId: string): string {
  return chunkId.replace(/-\d+$/, "");
}

/** The language most sure pieces were in, when more than half agree. */
export function usualLanguage(chunkId: string): string | undefined {
  const counts = heard.get(recordingOf(chunkId));
  if (!counts) return undefined;
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  for (const [language, count] of counts) {
    if (count >= ENOUGH_PIECES && count * 2 > total) return language;
  }
  return undefined;
}

export function noteLanguage(chunkId: string, language: unknown): void {
  if (typeof language !== "string" || language === "") return;
  const recording = recordingOf(chunkId);
  const counts = heard.get(recording) ?? new Map<string, number>();
  counts.set(language, (counts.get(language) ?? 0) + 1);
  // Put back last, so the one forgotten is the one longest unused.
  heard.delete(recording);
  heard.set(recording, counts);
  if (heard.size > MEETINGS_KEPT) heard.delete(heard.keys().next().value!);
}

export function forgetLanguages(): void {
  heard.clear();
}
