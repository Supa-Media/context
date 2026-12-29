import { previewSpeech } from "./browserSpeech";

type Recognition = {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  start(track: MediaStreamTrack): void;
  abort(): void;
};
type Constructor = {
  new (): Recognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
};

// Native results, including ones the browser calls final, are only guesses.
// Recording, its checkpoints and the final Whisper job never wait for them.
export function livePreview(stream: MediaStream, locale: string, show: (text: string) => void) {
  let recognition: Recognition | undefined, clone: MediaStreamTrack | undefined;
  let closed = false, pending = false, frames = 0, generation = 0, nativeAt = 0;
  let disabled = false, shown = "";
  const recent: Int16Array[] = [];
  const abort = new AbortController();
  function publish(text: string) {
    if (closed || text === shown) return;
    shown = text;
    try { show(text); } catch { /* A preview cannot interrupt capture. */ }
  }
  function detach() {
    const old = recognition;
    recognition = undefined;
    nativeAt = 0;
    if (old) {
      old.onresult = old.onend = old.onerror = null;
      try { old.abort(); } catch { /* already ended */ }
    }
    try { clone?.stop(); } catch { /* The original capture stays independent. */ }
    clone = undefined;
  }
  async function connect() {
    if (typeof window === "undefined" || /Electron/i.test(navigator.userAgent)) return;
    const host = window as Window & { SpeechRecognition?: Constructor; webkitSpeechRecognition?: Constructor };
    const ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
    if (!ctor?.available || !("processLocally" in ctor.prototype)) return;
    const status = await ctor.available({ langs: [locale], processLocally: true });
    if (closed || status !== "available") return;
    const input = stream.getAudioTracks()[0];
    if (!input || input.readyState !== "live") return;
    const engine = recognition = new ctor();
    engine.lang = locale;
    engine.processLocally = true;
    if (engine.processLocally !== true) return detach();
    engine.continuous = true;
    engine.interimResults = true;
    engine.onend = engine.onerror = detach;
    engine.onresult = event => {
      if (closed || engine !== recognition) return;
      const text = Array.from(event.results).slice(event.resultIndex).map(row => row[0].transcript).join(" ").trim();
      if (!text) return;
      nativeAt = performance.now();
      generation++;
      publish(text);
    };
    const track = input.clone();
    if (track === input) return detach();
    clone = track;
    engine.start(track);
  }
  void connect().catch(detach);

  return {
    accept(bytes: Uint8Array) {
      if (closed || disabled) return;
      recent.push(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
      if (recent.length > 200) recent.shift();
      if (++frames < 12 || pending || (nativeAt && performance.now() - nativeAt < 2400)) return;
      frames = 0;
      const pcm = new Float32Array(recent.length * 1600);
      let n = 0;
      for (const frame of recent) for (const sample of frame) pcm[n++] = sample / 32768;
      if (!pcm.some(x => Math.abs(x) > 0.001)) return;
      pending = true;
      const turn = generation;
      void previewSpeech(pcm, abort.signal).then(text => {
        if (!closed && turn === generation && text.trim()) publish(text.trim());
      }, () => { disabled = true; }).finally(() => { pending = false; });
    },
    boundary() {
      generation++;
      frames = 0;
      recent.length = 0;
      publish("");
    },
    close() {
      if (closed) return;
      publish("");
      closed = true;
      recent.length = 0;
      abort.abort();
      detach();
    },
  };
}
