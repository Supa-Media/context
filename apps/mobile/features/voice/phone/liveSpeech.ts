/** The account's own yes and the transcription service, through the app's signed-in client. */

import { makeFunctionReference } from "convex/server";
import type { ConvexReactClient } from "convex/react";
import { DICTATION_CONSENT_VERSION } from "@context/shared";
import type { SpeechPort } from "./speech";

type About = { about: "dictation" };
type Chunk = About & { audioBase64: string; mimeType: string; chunkId: string; offsetMs: number; durationMs: number };

// Named by path, as `meetings/capture/transcriber.ts` names it, and for its reasons.
const ANSWER = makeFunctionReference<"query", Record<string, never>, { dictation?: { allowed: boolean } } | null>("functions/transcriptionConsent:myTranscriptionConsent");
const ALLOW = makeFunctionReference<"mutation", About & { version: number }, null>("functions/transcriptionConsent:allowTranscription");
const TO_TEXT = makeFunctionReference<"action", Chunk, { segments: { text: string }[] }>("functions/meetings/transcribe:transcribeChunk");

/** How long the answer is waited for: offline, the client would wait for ever. */
const WAIT_MS = 6_000;

const soon = <T,>(work: Promise<T>) =>
  new Promise<T>((done, failed) => {
    const timer = setTimeout(() => failed(new Error("no answer")), WAIT_MS);
    work.then(done, failed).finally(() => clearTimeout(timer));
  });

let made = 0;

export function liveSpeech(client: Pick<ConvexReactClient, "query" | "mutation" | "action">): SpeechPort {
  return {
    allowed: async () => (await soon(client.query(ANSWER, {})))?.dictation?.allowed === true,
    allow: async () => void (await soon(client.mutation(ALLOW, { version: DICTATION_CONSENT_VERSION, about: "dictation" }))),
    async toText({ base64, mimeType, durationMs }) {
      const { segments } = await client.action(TO_TEXT, { audioBase64: base64, mimeType, chunkId: `spoken-${Date.now()}-${(made += 1)}`, offsetMs: 0, durationMs, about: "dictation" });
      return segments.map((each) => each.text.trim()).filter(Boolean).join(" ");
    },
  };
}
