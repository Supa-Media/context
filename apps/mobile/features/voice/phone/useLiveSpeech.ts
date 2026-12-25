import { useMemo } from "react";
import { useConvex } from "convex/react";
import { liveSpeech } from "./liveSpeech";
import type { SpeechPort } from "./speech";

/** The signed-in account's way to speak a message, or null with nobody signed in to ask. */
export function useLiveSpeech(): SpeechPort | null {
  const client = useConvex() as ReturnType<typeof useConvex> | undefined;
  return useMemo(() => (client === undefined ? null : liveSpeech(client)), [client]);
}
