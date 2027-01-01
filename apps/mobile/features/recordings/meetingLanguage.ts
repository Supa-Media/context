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

/** Recording, then piece, then its language: a piece sent twice still counts once. */
const heard = new Map<string, Map<string, string>>();

/** `chunkIdFor` ends in the piece's number; what comes before it is the recording. */
function recordingOf(chunkId: string): string {
  return chunkId.replace(/-\d+$/, "");
}

/** The language most sure pieces were in, when more than half agree. */
export function usualLanguage(chunkId: string): string | undefined {
  const pieces = heard.get(recordingOf(chunkId));
  if (!pieces) return undefined;
  const counts = new Map<string, number>();
  for (const language of pieces.values()) counts.set(language, (counts.get(language) ?? 0) + 1);
  for (const [language, count] of counts) {
    if (count >= ENOUGH_PIECES && count * 2 > pieces.size) return language;
  }
  return undefined;
}

export function noteLanguage(chunkId: string, language: unknown): void {
  if (typeof language !== "string" || language === "") return;
  const recording = recordingOf(chunkId);
  const pieces = heard.get(recording) ?? new Map<string, string>();
  pieces.set(chunkId, language);
  // Put back last, so the one forgotten is the one longest unused.
  heard.delete(recording);
  heard.set(recording, pieces);
  if (heard.size > MEETINGS_KEPT) heard.delete(heard.keys().next().value!);
}

export function forgetLanguages(): void {
  heard.clear();
}
