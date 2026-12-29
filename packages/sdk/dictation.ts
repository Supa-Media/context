import { getDesktopBridge } from "@context/desktop-bridge";
import { streamingDictation, type DictationOptions, type DictationEngine } from "@context/recordings/dictation";
import { createDictationEngine } from "@context/recordings/webDictation";

export type { DictationEngine, DictationHandlers, DictationOptions } from "@context/recordings/dictation";

export function createDictation(options: DictationOptions = {}): DictationEngine & { requiresConsent: boolean } {
  const bridge = getDesktopBridge();
  const browser = createDictationEngine();
  if (!bridge?.dictate) return { ...browser, requiresConsent: false };
  const native = streamingDictation(
    async (id, action) => JSON.parse(await bridge.dictate!(id, action)),
    () => "rec_" + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join(""),
    options,
  );
  let active = native;
  return {
    available: true, unavailable: "", requiresConsent: false,
    open(handlers) {
      active = native;
      native.open({ ...handlers, error(reason) {
        if (reason !== "unsupported" || !browser.available) return handlers.error(reason);
        active = browser;
        browser.open(handlers);
      } });
    },
    finalize() { active.finalize(); },
    abandon() { active.abandon(); },
  };
}
