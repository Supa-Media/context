/**
 * Speaking a message in the phone app: record, then type. The meetings' own microphone module does the recording and
 * the meetings' own service turns it into words, so nothing appears until the person stops. One press is one
 * recording; it is never kept for later, so a failure means saying it again, and the words on screen say so.
 */

import type { DictationEngine, DictationHandlers } from "../engine";
import type { PhoneNotice, PhoneNow, PhoneRecorder, SpeechPort } from "./speech";
import { untilTurnedOff } from "./turnedOff";

/** The longest one press records. Past it the recording is typed as if Stop was pressed. */
export const MOST_MS = 3 * 60_000;
/** The longest the words are waited for. With no connection the client would wait for ever. */
export const TYPING_MS = 60_000;

export interface PhoneEngine extends DictationEngine {
  /** Type what was said so far, where something is being said: the app is leaving the screen. */
  leave: () => void;
}

export function phoneEngine(recorder: PhoneRecorder, toText: SpeechPort["toText"], tell: (now: PhoneNow | null, notice?: PhoneNotice) => void = () => {}): PhoneEngine {
  /** The press being heard. A callback from any other one is dropped, which is what makes Discard deaf. */
  let press: { handlers: DictationHandlers; ready: Promise<boolean>; ending: boolean; gone: AbortController; settled: () => void; timer?: ReturnType<typeof setTimeout> } | null = null;

  const over = (mine: NonNullable<typeof press>, notice?: PhoneNotice) => {
    clearTimeout(mine.timer);
    mine.settled();
    // Given up on or put away: a recording still waiting to be sent must not go later.
    mine.gone.abort();
    if (press !== mine) return;
    press = null;
    tell(null, notice);
  };
  const fail = (mine: NonNullable<typeof press>, why: Parameters<DictationHandlers["error"]>[0]) => {
    const heard = press === mine;
    over(mine);
    if (heard) mine.handlers.error(why);
  };
  /** Closed with nothing typed or sent: deleted here, or by `finish` where it had already begun. */
  const putAway = (mine: NonNullable<typeof press>) => {
    over(mine);
    void mine.ready.then((on) => (on && !mine.ending ? recorder.drop() : undefined));
  };
  const finish = (atLimit = false) => {
    const mine = press;
    if (mine === null || mine.ending) return;
    mine.ending = true;
    clearTimeout(mine.timer);
    tell("typing");
    void (async () => {
      if (!(await mine.ready)) return;
      mine.timer = setTimeout(() => fail(mine, "unreachable"), TYPING_MS);
      try {
        const spoken = await recorder.finish();
        const words = press === mine && spoken !== null ? await toText(spoken, mine.gone.signal) : "";
        if (press !== mine) return;
        over(mine, words === "" ? "unheard" : atLimit ? "limit" : undefined);
        if (words !== "") mine.handlers.final(words);
        mine.handlers.ended();
      } catch {
        fail(mine, "unreachable");
      } finally {
        clearTimeout(mine.timer);
      }
    })();
  };

  return {
    available: true,
    unavailable: "",
    open(handlers) {
      const mine: NonNullable<typeof press> = { handlers, ending: false, gone: new AbortController(), settled: () => {}, ready: Promise.resolve(false) };
      press = mine;
      mine.settled = untilTurnedOff(() => {
        putAway(mine);
        handlers.ended();
      });
      tell("opening");
      mine.ready = recorder
        .start(() => {
          if (press !== mine || mine.ending) return;
          void recorder.drop();
          fail(mine, "no-microphone");
        })
        .then(
          (problem) => {
            if (problem !== null) {
              fail(mine, problem);
              return false;
            }
            // Put away while the phone was still asking for the microphone.
            if (press !== mine) {
              void recorder.drop();
              return false;
            }
            if (!mine.ending) {
              tell("listening");
              mine.timer = setTimeout(() => finish(true), MOST_MS);
            }
            return true;
          },
          () => {
            fail(mine, "no-microphone");
            return false;
          },
        );
    },
    finalize: () => finish(),
    abandon() {
      if (press !== null) putAway(press);
    },
    leave: () => finish(),
  };
}
