// The shell's service worker caches same-origin /assets/ requests. Download
// files only. No microphone, recognizer, worker or GPU is started by preload.
const root = "/assets/speech-v1/";
export const PCM_PROCESSOR = "/assets/context-meeting-pcm-v1.js";
const assets = [
  PCM_PROCESSOR,
  ...[
    "worker.js", "transformers.min.js", "ort-wasm-simd-threaded.jsep.mjs",
    "model/config.json", "model/generation_config.json", "model/preprocessor_config.json",
    "model/tokenizer.json", "model/tokenizer_config.json", "ort-wasm-simd-threaded.jsep.wasm",
    "model/onnx/encoder_model.onnx.0", "model/onnx/encoder_model.onnx.1",
    "model/onnx/decoder_model_merged_quantized.onnx.0", "model/onnx/decoder_model_merged_quantized.onnx.1",
  ].map(name => root + name),
];

let scheduled = false;
let ready = false;
function permitted(): boolean {
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return navigator.onLine !== false && !network?.saveData && !network?.effectiveType?.includes("2g");
}

export async function preloadSpeechAssets(): Promise<void> {
  if (!navigator.serviceWorker?.controller || !permitted()) return;
  const space = await navigator.storage?.estimate?.().catch(() => undefined);
  if (space?.quota && space.quota - (space.usage ?? 0) < 180 * 1024 * 1024) return;
  for (const url of assets) {
    if (!permitted()) return;
    try {
      if (typeof caches !== "undefined" && await caches.match(url)) continue;
    } catch { /* Leave cache lookup to the service worker. */ }
    const response = await fetch(url, { priority: "low" } as RequestInit);
    if (!response.ok || response.redirected || response.headers.get("content-type")?.includes("text/html")) {
      throw Error("Speech assets unavailable");
    }
    // Consume each response before starting another, without holding the model in JS.
    const reader = response.body?.getReader();
    if (reader) while (!(await reader.read()).done) { /* drain */ }
  }
  ready = true;
}

export function scheduleSpeechPreload(): void {
  if (ready || scheduled || typeof window === "undefined") return;
  try {
    if (!navigator.serviceWorker) return;
  } catch { return; } // Storage can be blocked by browser policy.
  if (!navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener("controllerchange", scheduleSpeechPreload, { once: true });
    return;
  }
  scheduled = true;
  const run = async () => {
    try {
      if (navigator.locks) await navigator.locks.request("context-speech-preload", preloadSpeechAssets);
      else await preloadSpeechAssets();
    } catch { /* Record can always load the model independently. */ }
    finally {
      scheduled = false;
      if (!ready) window.addEventListener("online", scheduleSpeechPreload, { once: true });
    }
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: 15000 });
  else window.setTimeout(run, 2500);
}
export function speechAssetsReady(): boolean { return ready; }
