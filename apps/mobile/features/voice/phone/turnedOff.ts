/** Turning this off on this phone: every press in progress is put away at once, before the account hears of it. */

const presses = new Set<() => void>();

/** Runs `stop` if this is turned off before the answer is called. */
export function untilTurnedOff(stop: () => void): () => void {
  presses.add(stop);
  return () => void presses.delete(stop);
}

/** The microphone closes, the phone's copy is deleted, and nothing already said is sent. */
export function stopSpeaking(): void {
  [...presses].forEach((stop) => stop());
}
