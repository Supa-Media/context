import { useMemo, useRef } from "react";
import { useAuthToken } from "@convex-dev/auth/react";
import { useConvex } from "convex/react";
import { liveSpeech } from "./liveSpeech";
import type { SpeechPort } from "./speech";

/** The signed-in account's way to speak a message, or null with nobody signed in to ask. */
export function useLiveSpeech(): SpeechPort | null {
  const client = useConvex() as ReturnType<typeof useConvex> | undefined;
  // Read at each send. Every press asks the account first over the live connection, which is what renews it.
  const token = useRef<string | null>(null);
  token.current = useAuthToken();
  return useMemo(() => (client === undefined ? null : liveSpeech(client, { url: client.url, token: () => token.current })), [client]);
}
