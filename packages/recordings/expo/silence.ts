/**
 * Notices that Android is handing us silence in place of the microphone.
 *
 * During a call, or while another app holds the microphone, Android leaves our recorder running and fills it with
 * zeros. It raises no error (https://developer.android.com/media/platform/sharing-audio-input). `expo-audio` reports
 * a reading of exactly nothing as -160 dB. A live microphone in a quiet room still reads something now and then, so
 * only an unbroken run of nothing counts.
 */
const NOTHING_DB = -160;
/** Longer than a room holds its breath, and than a new recorder takes to give its first reading. */
const SAY_AFTER_MS = 8000;

export function createSilenceWatch(deps: { told(): void; back(): void }) {
  let since: number | null = null;
  let told = false;
  return {
    /** Every meter reading, across the new recorder Android gets every few seconds. */
    heard(db: number | null) {
      if (db === null) return;
      if (db > NOTHING_DB) {
        since = null;
        if (told) deps.back();
        told = false;
        return;
      }
      since ??= Date.now();
      if (told || Date.now() - since < SAY_AFTER_MS) return;
      told = true;
      deps.told();
    },
    /** Nothing was listening for a while, which is not silence. What was said stands until something is heard. */
    restart() { since = null; },
    /** Said, and not heard anything since. A fresh recorder opening does not mean the microphone is ours. */
    silent: () => told,
  };
}
