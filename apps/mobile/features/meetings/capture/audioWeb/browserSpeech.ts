import * as browser from "@context/recordings/browser";
import type { ChunkTranscription, TranscribeChunkArgs } from "../transcriber";
import { segmentIdFor } from "@context/recordings/chunks";

export function browserSpeechSupported() { return browser.browserSpeechSupported(); }
export function warmBrowserSpeech() { browser.warmBrowserSpeech(); }

export async function recognizeBrowserChunk(input: TranscribeChunkArgs): Promise<ChunkTranscription> {
  const text = await browser.recognizeAudio(input.audioBase64);
  if (text === null) throw Error("No transcript for recorded audio");
  if (!text) return { segments: [], refusedSegments: 0 };
  return {
    segments: [{
      id: segmentIdFor(input.chunkId, 0), text, startMs: input.offsetMs,
      endMs: input.offsetMs + input.durationMs, speaker: null, channel: "mic", confidence: null,
    }],
    refusedSegments: 0,
  };
}
