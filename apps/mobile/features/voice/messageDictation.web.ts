import { createDictation, type DictationEngine } from "@context/sdk/dictation";
import type { SpeechPort } from "./phone/speech";
import { untilTurnedOff } from "./phone/turnedOff";

// Inline comment boxes live outside React. Bind the account once at the
// signed-in shell and snapshot it at mic press, never at upload time.
let connection: { port: SpeechPort; gone: AbortController } | undefined;
export function bindDraftSpeech(port: SpeechPort | null) {
  if (!port) return;
  const mine = { port, gone: new AbortController() };
  connection = mine;
  return () => {
    if (connection === mine) connection = undefined;
    mine.gone.abort();
  };
}

export function createMessageDictation(): DictationEngine {
  let bound: typeof connection;
  const engine = createDictation({
    async canUpload() {
      const scope = bound;
      if (!scope || scope !== connection || scope.gone.signal.aborted) return false;
      return await scope.port.allowed() && scope === connection && !scope.gone.signal.aborted;
    },
    async toText(clip, signal) {
      if (!bound || bound !== connection || bound.gone.signal.aborted || signal.aborted) throw Error("Draft closed");
      return bound.port.toText(clip, signal);
    },
    onRevoke(stop) {
      const signal = bound?.gone.signal;
      signal?.addEventListener("abort", stop);
      const off = untilTurnedOff(stop);
      return () => { off(); signal?.removeEventListener("abort", stop); };
    },
  });
  return {
    ...engine,
    open(handlers) {
      bound = connection;
      engine.open(handlers);
    },
  };
}
