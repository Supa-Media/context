/**
 * Notices that the phone paused our recorder, and gets it going again.
 *
 * A call or Siri makes `expo-audio` pause every recorder on an iPhone. It sends no event, and starts them again only
 * when iOS says audio may resume. So the only sign is `isRecording`, asked on the slicing timer.
 *
 * The paused recorder is kept, not replaced. iOS lets it carry on behind a locked screen, where it can refuse to
 * start a new one. Only with the app on the screen, where a start is allowed, is a recorder that won't restart
 * given up for a fresh one.
 */

/** Long enough that a change of headphones says nothing; short enough that nobody talks on for long. */
const SAY_AFTER_MS = 1500;
const TRY_EVERY_MS = 2000;
const REOPEN_AFTER_MS = 10_000;
/** A gap between polls this long means iOS had stopped the app itself, and a whole pause can hide in it. */
const SLEPT_MS = 2000;

export interface PauseWatch {
  /** A new recorder is running. */
  reset(): void;
  /** Whether the recorder is running now, asked on every slicing tick. */
  poll(): boolean;
}

export function createPauseWatch(deps: {
  input(): { isRecording: boolean; record(): void; pause(): void } | null;
  onScreen(): boolean;
  /** Save what was heard before the pause. */
  flush(): void;
  /** Put later audio where the clock says it is. */
  catchUp(): void;
  told(): void;
  back(): void;
  reopen(pausedAt: number): void;
}): PauseWatch {
  let paused: { since: number; tried: number; flushed: boolean; told: boolean } | null = null;
  let polled = Date.now();
  let behind = false;

  function restart(input: NonNullable<ReturnType<typeof deps.input>>) {
    // `record()` does nothing unless the module thinks its recorder is paused. Leave it thinking so after a refusal,
    // or its own resume at the end of a call does nothing either.
    try {
      input.pause();
      input.record();
      if (input.isRecording === false) input.pause();
    } catch { /* The microphone is still somebody else's. */ }
  }

  return {
    reset() {
      if (paused?.told) deps.back();
      paused = null;
      behind = false;
      polled = Date.now();
    },
    poll() {
      const now = Date.now();
      behind ||= now - polled > SLEPT_MS;
      polled = now;
      const input = deps.input();
      if (!input) return false;
      if (input.isRecording === false) {
        behind = true;
        paused ??= { since: now, tried: now, flushed: false, told: false };
        if (!paused.flushed) {
          try {
            deps.flush();
            paused.flushed = true;
          } catch { /* Still being written. Asked again next time, and it stays in the file. */ }
        }
        if (!paused.told && now - paused.since >= SAY_AFTER_MS) {
          paused.told = true;
          deps.told();
        }
        if (now - paused.tried >= TRY_EVERY_MS) {
          paused.tried = now;
          restart(input);
        }
        if (input.isRecording === false) {
          if (now - paused.since >= REOPEN_AFTER_MS && deps.onScreen()) deps.reopen(paused.since);
          return false;
        }
      }
      if (behind) deps.catchUp();
      behind = false;
      if (paused?.told) deps.back();
      paused = null;
      return true;
    },
  };
}
