/**
 * Notices that the phone paused our recorder, and gets it going again.
 *
 * A call or Siri makes `expo-audio` pause every recorder on an iPhone. It sends no event, and starts them again only
 * when iOS says audio may resume. So the only sign is `isRecording`, asked on the slicing timer.
 *
 * The paused recorder is kept, not replaced. iOS lets it carry on behind a locked screen, where it can refuse to
 * start a new one. It is given up only for a fresh recorder that has just been seen to record: the app being on the
 * screen does not mean the call is over.
 */

/** Long enough that a change of headphones says nothing; short enough that nobody talks on for long. */
const SAY_AFTER_MS = 1500;
const TRY_EVERY_MS = 2000;
const PROBE_EVERY_MS = 10_000;
/** A gap between polls this long means iOS had stopped the app itself, and a whole pause can hide in it. */
const SLEPT_MS = 2000;

export interface PauseWatch {
  /** A new recorder was opened. */
  reset(): void;
  /** Whether the recorder is running now, asked on every slicing tick. */
  poll(): Promise<boolean>;
}

export function createPauseWatch(deps: {
  input(): { isRecording: boolean; record(): void; pause(): void } | null;
  /** Whether this session may record now. One without background audio may not, away from the screen. */
  allowed(): boolean;
  /** Whether a fresh recorder really records at this moment. Never asked away from the screen, where iOS may refuse. */
  freshStarts(): Promise<boolean>;
  /** Save what was heard before the pause. */
  flush(): void;
  /** Put later audio where the clock says it is. */
  catchUp(): void;
  told(): void;
  /** The recorder is running. Said on every return, told or not. */
  back(): void;
  reopen(pausedAt: number): void;
}): PauseWatch {
  let paused: { since: number; tried: number; probed: number; flushed: boolean; told: boolean } | null = null;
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
      paused = null;
      behind = false;
      polled = Date.now();
    },
    async poll() {
      const now = Date.now();
      behind ||= now - polled > SLEPT_MS;
      polled = now;
      const input = deps.input();
      if (!input) return false;
      if (input.isRecording === false) {
        behind = true;
        paused ??= { since: now, tried: now, probed: now, flushed: false, told: false };
        if (!paused.flushed) {
          try {
            deps.flush();
            paused.flushed = true;
          } catch { /* Still being written. Asked again next time, and it stays in the file. */ }
        }
        if (!deps.allowed()) return false;
        if (!paused.told && now - paused.since >= SAY_AFTER_MS) {
          paused.told = true;
          deps.told();
        }
        if (now - paused.tried >= TRY_EVERY_MS) {
          paused.tried = now;
          restart(input);
        }
        if (input.isRecording === false) {
          if (now - paused.probed >= PROBE_EVERY_MS) {
            paused.probed = now;
            if (await deps.freshStarts()) deps.reopen(paused.since);
          }
          return false;
        }
      }
      if (behind) deps.catchUp();
      behind = false;
      if (paused) deps.back();
      paused = null;
      return true;
    },
  };
}
