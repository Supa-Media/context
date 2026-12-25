/** The account's own yes and the transcription service, through the app's signed-in client. */

import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import type { ConvexReactClient } from "convex/react";
import { DICTATION_CONSENT_VERSION } from "@context/shared";
import type { SpeechPort } from "./speech";

type About = { about: "dictation" };
type Chunk = About & { audioBase64: string; mimeType: string; chunkId: string; offsetMs: number; durationMs: number };

// Named by path, as `meetings/capture/transcriber.ts` names it, and for its reasons.
const ANSWER = makeFunctionReference<"query", Record<string, never>, { dictation?: { allowed: boolean } } | null>("functions/transcriptionConsent:myTranscriptionConsent");
const ALLOW = makeFunctionReference<"mutation", About & { version: number }, null>("functions/transcriptionConsent:allowTranscription");
const WITHDRAW = makeFunctionReference<"mutation", About, null>("functions/transcriptionConsent:withdrawTranscription");
const TO_TEXT = makeFunctionReference<"action", Chunk, { segments: { text: string }[] }>("functions/meetings/transcribe:transcribeChunk");

/** How long the answer is waited for: offline, the client would wait for ever. */
const WAIT_MS = 6_000;

const soon = <T,>(work: Promise<T>) =>
  new Promise<T>((done, failed) => {
    const timer = setTimeout(() => failed(new Error("no answer")), WAIT_MS);
    work.then(done, failed).finally(() => clearTimeout(timer));
  });

let made = 0;

/** What sending takes: where to, whose it is, and the network. */
export interface Sending {
  url: string;
  token: () => string | null;
  fetchImpl?: typeof fetch;
}

/**
 * The recording goes as one request of its own, not through the live connection: that one keeps what it could not send
 * and sends it when the phone is back online, after the person was told it wasn't typed or has turned this off.
 */
async function sendOnce(chunk: Chunk, { url, token, fetchImpl = (...asked) => globalThis.fetch(...asked) }: Sending, gone: AbortSignal) {
  const auth = token();
  if (gone.aborted || auth === null) throw new Error("not sent");
  const http = new ConvexHttpClient(url, { auth, logger: false, fetch: (input, init) => fetchImpl(input, { ...init, signal: gone }) });
  return http.action(TO_TEXT, chunk);
}

export function liveSpeech(client: Pick<ConvexReactClient, "query" | "mutation">, sending: Sending): SpeechPort {
  /** A yes being taken back. The live connection keeps a yes it could not send, and sends this one after it, in order. */
  let owed: Promise<unknown> = Promise.resolve();
  const takeBack = () => {
    owed = client.mutation(WITHDRAW, { about: "dictation" });
    owed.catch(() => {});
    return owed;
  };
  return {
    // Until the no has landed the account may still read yes, so nothing is asked of it before then.
    allowed: async () => (await soon(owed.catch(takeBack).then(() => client.query(ANSWER, {}))))?.dictation?.allowed === true,
    async allow(gone) {
      const refused = () => void takeBack();
      gone.addEventListener("abort", refused);
      try {
        await soon(client.mutation(ALLOW, { version: DICTATION_CONSENT_VERSION, about: "dictation" }));
        if (!gone.aborted) owed = Promise.resolve();
      } catch (unsaved) {
        // The person is told it didn't save, so it must not save later.
        if (!gone.aborted) refused();
        throw unsaved;
      } finally {
        gone.removeEventListener("abort", refused);
      }
    },
    async toText({ base64, mimeType, durationMs }, gone) {
      const { segments } = await sendOnce({ audioBase64: base64, mimeType, chunkId: `spoken-${Date.now()}-${(made += 1)}`, offsetMs: 0, durationMs, about: "dictation" }, sending, gone);
      return segments.map((each) => each.text.trim()).filter(Boolean).join(" ");
    },
  };
}
