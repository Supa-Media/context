// Browser final transcription always uses the local Whisper worker first.
export function browserSpeechSupported(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined" && typeof Worker !== "undefined" &&
    typeof OfflineAudioContext !== "undefined" && typeof WebAssembly !== "undefined" &&
    typeof OfflineAudioContext.prototype.decodeAudioData === "function";
}

/**
 * What somebody said, without Whisper's labels for what it heard instead: `[BLANK_AUDIO]`, `(sad music)`.
 *
 * Nobody speaks a square bracket, so those always go. Round ones go only when nothing but labels is there: inside a
 * sentence they may be the person's own words, and a label left in costs less than words taken out.
 */
export function spokenWords(text: string): string {
  const said = text.replace(/\[[^[\]]*\]/g, " ").replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(said.replace(/\([^()]*\)/g, "")) ? said : "";
}

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let queued = 0;
let serial = Promise.resolve();
function whisper(samples?: Float32Array, signal?: AbortSignal): Promise<string> {
  queued++;
  const task = serial.then(() => new Promise<string>((resolve, reject) => {
    if (signal?.aborted) return reject(Error("Cancelled"));
    clearTimeout(idle);
    const current = worker ??= new Worker("/assets/speech-v1/worker.js", { type: "module" });
    const fail = () => {
      clearTimeout(timer);
      current.terminate();
      worker = undefined;
      reject(Error("Whisper unavailable"));
    };
    const timer = setTimeout(fail, 90_000);
    current.onerror = current.onmessageerror = fail;
    current.onmessage = ({ data }) => {
      if (typeof data?.text !== "string") return fail();
      clearTimeout(timer);
      current.onmessage = current.onerror = current.onmessageerror = null;
      idle = setTimeout(() => { current.terminate(); worker = undefined; }, 120_000);
      resolve(data.text);
    };
    try { current.postMessage({ samples }); } catch { fail(); }
  }));
  const done = () => { queued--; };
  serial = task.then(done, done);
  return task;
}

export function warmBrowserSpeech(): void {
  void whisper().catch(() => {});
}

export function previewSpeech(samples: Float32Array, signal: AbortSignal) {
  // Never place speculative work ahead of a waiting final or recovery job.
  return queued ? Promise.resolve("") : whisper(samples, signal).then(spokenWords);
}

async function decode(audioBase64: string) {
  const bytes = Uint8Array.from(atob(audioBase64), c => c.charCodeAt(0));
  const decoded = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes.buffer);
  if (!decoded.length) throw Error("Incomplete audio");
  const samples = new Float32Array(decoded.length);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const channel = decoded.getChannelData(c);
    for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! + channel[i]! / decoded.numberOfChannels;
  }
  return samples;
}

export async function recognizeDraft(audioBase64: string, signal: AbortSignal) {
  const samples = await decode(audioBase64);
  if (!samples.some(sample => Math.abs(sample) > 0.0001)) return "";
  const text = (await whisper(samples, signal)).trim();
  if (!text) throw Error("No local transcript");
  return spokenWords(text);
}

/** `""` is a clip with no words in it. `null` is no answer, and the clip is tried another way. */
export async function recognizeAudio(audioBase64: string): Promise<string | null> {
  const samples = await decode(audioBase64);
  if (!samples.some(sample => Math.abs(sample) > 0.0001)) return "";
  const text = (await whisper(samples)).trim();
  return text ? spokenWords(text) : null;
}
