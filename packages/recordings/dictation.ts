// A session is confined to the current draft. No durable recording or recovery ID.
export type DictationFailure = "denied" | "no-microphone" | "unreachable" | "unsupported" | "offline";
export interface DictationHandlers {
  interim(text: string): void;
  final(text: string): void;
  error(reason: DictationFailure): void;
  ended(): void;
}
export interface DictationEngine {
  readonly available: boolean;
  readonly unavailable: string;
  open(handlers: DictationHandlers): void;
  finalize(): void;
  abandon(): void;
}
export type DictationCommand = "open" | "read" | "stop" | "cancel";
export type DictationReply = { state: "opening" | "listening" | "final" | "denied" | "no-microphone" | "unreachable" | "unsupported"; text?: string };
export type DictationHost = (id: string, action: DictationCommand) => Promise<DictationReply>;
export interface DictationOptions {
  busy?: () => boolean;
  status?: (now: "opening" | "listening" | "typing" | null, notice?: "unheard" | "limit") => void;
  // Explicitly supplied and consent-checked by the host app. Never used mid-phrase.
  canUpload?: () => Promise<boolean>;
  toText?: (audio: {base64: string; durationMs: number; mimeType: string}, signal: AbortSignal) => Promise<string>;
  onRevoke?: (stop: () => void) => () => void;
}

export function streamingDictation(host: DictationHost, makeId: () => string, options: DictationOptions = {}): DictationEngine {
  let current: { stop(): void; cancel(): void } | undefined;
  return {
    available: true, unavailable: "",
    open(handlers) {
      if (current || options.busy?.()) return handlers.error("no-microphone");
      const id = makeId();
      let timer: ReturnType<typeof setTimeout>, deadline: ReturnType<typeof setTimeout>;
      let last: string | undefined, stopping = false, sent = false, pending = false;
      let unwatch: (() => void) | undefined;
      function clear(notice?: "unheard" | "limit") {
        current = undefined;
        clearTimeout(timer);
        clearTimeout(deadline);
        unwatch?.();
        options.status?.(null, notice);
      }
      function cancel() {
        if (current !== session) return;
        clear();
        void host(id, "cancel").catch(() => {});
      }
      function fail(reason: DictationFailure) {
        if (current !== session) return;
        cancel();
        handlers.error(reason);
      }
      async function poll(action: DictationCommand = "read") {
        if (current !== session || pending) return;
        pending = true;
        if (stopping && !sent) { action = "stop"; sent = true; }
        try {
          const reply = await host(id, action);
          if (current !== session) return;
          const text = reply.text ?? "";
          if (reply.state === "final") {
            clear(text.trim() ? undefined : "unheard");
            handlers.interim("");
            if (text.trim()) handlers.final(text);
            handlers.ended();
            return;
          }
          if (reply.state !== "opening" && reply.state !== "listening") return fail(reply.state);
          if (reply.state === "listening" && text !== last) {
            if (last === undefined && !stopping) options.status?.("listening");
            last = text;
            handlers.interim(text);
          }
          pending = false;
          if (current === session) timer = setTimeout(() => void poll(), stopping && !sent ? 0 : 100);
        } catch { fail("unreachable"); }
      }
      function stop() {
        if (stopping || current !== session) return;
        stopping = true;
        options.status?.("typing");
        clearTimeout(timer);
        clearTimeout(deadline);
        deadline = setTimeout(() => fail("unreachable"), 15000);
        void poll();
      }
      const session = { stop, cancel };
      current = session;
      unwatch = options.onRevoke?.(() => { cancel(); handlers.ended(); });
      options.status?.("opening");
      deadline = setTimeout(stop, 180000);
      void poll("open");
    },
    finalize() { current?.stop(); },
    abandon() { current?.cancel(); },
  };
}
