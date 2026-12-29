# Local browser meeting speech

Record opens the selected microphone and shared audio before starting the language probe or loading Whisper. A browser permission prompt and the system-audio chooser can still delay capture. The native desktop bridge keeps its own engine.

## Engines and consent

An installed browser language pack is tried first with local processing required. A silent Web Audio destination feeds the recorded mix to the recognizer. Only final results after playback completes are accepted. No second microphone is requested. An unavailable recognizer, recognition error or early end hands the same audio to the local Whisper worker.

The worker runs multilingual Whisper Tiny with a full-precision encoder and quantized decoder. The WebGPU encoder uses the CPU decoder. A GPU error retries with WebAssembly. The quantized GPU encoder returned unrelated words in the Chrome smoke test, so keep the full precision encoder. Inference is serial to bound memory. Input stays in the browser during model loading.

A failed local attempt may use cloud transcription only with permission at recording start and at dispatch. The meeting is marked cloud before any upload. A local-only chunk remains local across reloads and changing consent. A cloud refusal clears cloud-eligible backlog. Sign-out clears both. Unsupported browsers still follow the existing cloud permission flow.

## Storage and release

Run `pnpm run speech-assets` in apps/mobile before local web export. Production, staging and preview builds run the pinned download script. The runtime, model and configuration total approximately 85 MiB. The first use of Whisper needs connectivity. The app shell service worker caches the versioned /assets/speech-v1/ resources. Change that path in both the builder and client when changing worker or model bytes. No external inference endpoint is used by the worker.

Signed-in capture queues independent four-second files and a short tail. Hiding the page attempts an early checkpoint. Stop waits for the storage writes. The active slice, a write in progress, browser eviction, lack of durable storage and the visitor demo are exceptions to reload recovery. A browser may throttle background timers. Confirmed files are removed after the transcript write. The offline first-use case queues audio until the model is available.

## Smoke test

Use a fresh browser profile and synthetic speech. Start with the model uncached, observe capture before asset requests finish and verify words before Stop. Repeat offline after caching. Reload after a chunk has committed to IndexedDB but before recognition returns. Check for the same words once, no audio upload and an empty queue after persistence. Repeat with GPU disabled. Test an installed local speech pack and real microphone plus shared tab separately.
