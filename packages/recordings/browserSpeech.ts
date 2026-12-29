// Only the browser MediaRecorder opts in. An embedded desktop renderer must
// never probe the browser speech service.
export function browserSpeechSupported(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined" && typeof Worker !== "undefined" &&
    typeof OfflineAudioContext !== "undefined" && typeof WebAssembly !== "undefined" &&
    typeof OfflineAudioContext.prototype.decodeAudioData === "function";
}

type Recognition = {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  onstart: () => void;
  onend: () => void;
  onerror: () => void;
  onresult: (event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
  start(track: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
};
type Constructor = {
  new (): Recognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
};

let native: Promise<Constructor | null> | undefined;
async function installed(): Promise<Constructor | null> {
  const host = window as Window & { SpeechRecognition?: Constructor; webkitSpeechRecognition?: Constructor };
  const ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  if (!ctor?.available || !("processLocally" in ctor.prototype) || /Electron/i.test(navigator.userAgent)) return null;
  const status = await Promise.race([
    ctor.available({ langs: [navigator.language], processLocally: true }),
    new Promise<null>(resolve => setTimeout(() => resolve(null), 800)),
  ]);
  return status === "available" ? ctor : null;
}

// Feed only the saved mixed track, never open a second microphone. An early
// end or a partial hypothesis cannot acknowledge the stored slice.
async function recognizeTrack(ctor: Constructor, audio: AudioBuffer): Promise<string> {
  const context = new AudioContext();
  try {
    if (context.state !== "running") throw Error("Browser playback suspended");
    const source = context.createBufferSource();
    source.buffer = audio;
    const output = context.createMediaStreamDestination();
    source.connect(output);
    const track = output.stream.getAudioTracks()[0];
    if (!track) throw Error("No audio track");
    const recognizer = new ctor();
    recognizer.lang = navigator.language;
    recognizer.processLocally = true;
    recognizer.continuous = true;
    let complete = false;
    let words = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<string>((resolve, reject) => {
        const fail = () => reject(Error("Local speech unavailable"));
        timer = setTimeout(fail, audio.duration * 1000 + 4000);
        recognizer.onresult = event => {
          words = Array.from(event.results).filter(row => row.isFinal).map(row => row[0].transcript).join(" ").trim();
        };
        recognizer.onstart = () => source.start();
        source.onended = () => {
          complete = true;
          try { recognizer.stop(); } catch { fail(); }
        };
        recognizer.onerror = fail;
        recognizer.onend = () => complete && words ? resolve(words) : fail();
        recognizer.start(track);
      });
    } finally {
      clearTimeout(timer);
      track.stop();
      try { recognizer.abort(); } catch { /* already stopped */ }
    }
  } finally {
    void context.close().catch(() => {});
  }
}

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let serial = Promise.resolve();
function whisper(samples?: Float32Array, signal?: AbortSignal): Promise<string> {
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
  serial = task.then(() => {}, () => {});
  return task;
}

export function warmBrowserSpeech(): void {
  native = installed().catch(() => null);
  void native.then(ctor => ctor ? undefined : whisper()).catch(() => {});
}

export function previewSpeech(samples: Float32Array, signal: AbortSignal) {
  return whisper(samples, signal);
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
  return { samples, decoded };
}

export async function recognizeDraft(audioBase64: string, signal: AbortSignal) {
  const { samples } = await decode(audioBase64);
  if (!samples.some(sample => Math.abs(sample) > 0.0001)) return "";
  const text = (await whisper(samples, signal)).trim();
  if (!text) throw Error("No local transcript");
  return text;
}

export async function recognizeAudio(audioBase64: string): Promise<string | null> {
  const { samples, decoded } = await decode(audioBase64);
  if (!samples.some(sample => Math.abs(sample) > 0.0001)) return "";
  const ctor = await (native ??= installed().catch(() => null));
  let text = "";
  if (ctor) {
    try { text = await recognizeTrack(ctor, decoded); }
    catch { native = Promise.resolve(null); }
  }
  if (!text) text = (await whisper(samples)).trim();
  return text || null;
}
