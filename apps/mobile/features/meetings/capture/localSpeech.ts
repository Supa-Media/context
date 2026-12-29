import { browserSpeechSupported } from "./audioWeb/browserSpeech";
import { speechHost } from "./appleSpeech";
import { segmentIdFor } from "@context/recordings/chunks";
import type { ChunkTranscriber } from "./transcriber";

export interface SpeechHost {
  speechReady(): boolean;
  authorizeSpeech(): Promise<boolean>;
  recognizeMeeting(wav: string): Promise<string | null>;
}

export function deviceSpeech(host: SpeechHost): ChunkTranscriber {
  return {
    transcribesAt: "device",
    async transcribe({ audioBase64, chunkId, offsetMs, durationMs }) {
      const text = await host.recognizeMeeting(audioBase64);
      if (typeof text !== "string") throw new Error("Waiting for on-device speech recognition.");
      if (!text.trim()) return { segments: [], refusedSegments: 0 };
      return {
        segments: [{
          id: segmentIdFor(chunkId, 0),
          startMs: offsetMs,
          endMs: offsetMs + durationMs,
          channel: "mic",
          speaker: null,
          confidence: null,
          text: text.trim(),
        }],
        refusedSegments: 0,
      };
    },
  };
}

export function canRecognizeOffline(): boolean {
  return speechHost() !== null || browserSpeechSupported();
}
