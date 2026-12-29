import { getDesktopBridge } from "@context/desktop-bridge";
import { streamingDictation, type DictationOptions, type DictationEngine } from "@context/recordings/dictation";
import { browserDraft } from "@context/recordings/browser";

export type { DictationEngine, DictationHandlers, DictationOptions } from "@context/recordings/dictation";

export function createDictation(options: DictationOptions = {}): DictationEngine & { requiresConsent: boolean } {
  const bridge = getDesktopBridge();
  const browser = browserDraft(options);
  if (!bridge?.dictate) return { ...browser, requiresConsent: false };
  const native = streamingDictation(
    async (id, action) => JSON.parse(await bridge.dictate!(id, action)),
    () => "rec_" + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join(""),
    options,
  );
  let active = native;
  let draft: { stopping: boolean } | undefined;
  return {
    available: true, unavailable: "", requiresConsent: false,
    open(handlers) {
      if (draft) return handlers.error("no-microphone");
      const mine = { stopping: false };
      draft = mine;
      const done = () => { if (draft === mine) draft = undefined; };
      const wrapped = { ...handlers, ended() { done(); handlers.ended(); },
        error(reason: Parameters<typeof handlers.error>[0]) { done(); handlers.error(reason); } };
      active = native;
      native.open({ ...wrapped, error(reason) {
        if (draft !== mine) return;
        if (mine.stopping || reason !== "unsupported" || !browser.available) return wrapped.error(reason);
        active = browser;
        browser.open(wrapped);
      } });
    },
    finalize() { if (draft) draft.stopping = true; active.finalize(); },
    abandon() { draft = undefined; active.abandon(); },
  };
}
