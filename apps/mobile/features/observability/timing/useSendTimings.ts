import { useEffect } from "react";
import { Platform } from "react-native";
import { heldGrant } from "../../agent/consoleGrantCache";
import { MCP_ENDPOINT } from "../../console/placeholderData";
import { returnTimings, takeTimings, timingPlatform } from "./queue";

/** How often what is held is sent, and the most one send carries (`MAX_TIMINGS` on the gateway). */
export const SEND_EVERY_MS = 60_000;
export const PER_SEND = 100;

/** `POST /app/timings` on the gateway that serves `endpoint`, or null where that is not a web address. */
export function timingsUrl(endpoint: string): string | null {
  try {
    return `${new URL(endpoint).origin}/app/timings`;
  } catch {
    return null;
  }
}

/**
 * Sends what is held, with a grant the app already has: it never asks for one, because each is counted against the
 * hour's limit. With none, the timings wait. A send that found no server is put back; a refused one is dropped.
 */
export async function sendTimings(url: string, token: string | null, send: typeof fetch = globalThis.fetch): Promise<void> {
  if (token === null) return;
  const timings = takeTimings(PER_SEND);
  if (timings.length === 0) return;
  try {
    const response = await send(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ platform: timingPlatform(), timings }),
      // So the last ones still leave as the tab closes.
      keepalive: true,
    });
    if (response.status === 401 || response.status >= 500) returnTimings(timings);
  } catch {
    returnTimings(timings);
  }
}

/** Sends the app's load times while someone is signed in. Mounted once, by `FeedbackHost`. */
export function useSendTimings(): void {
  useEffect(() => {
    const url = timingsUrl(MCP_ENDPOINT);
    if (url === null) return;
    const send = () => void sendTimings(url, heldGrant()?.accessToken ?? null);
    const every = setInterval(send, SEND_EVERY_MS);
    const hiding = () => {
      if (document.visibilityState === "hidden") send();
    };
    const page = Platform.OS === "web" && typeof document !== "undefined";
    if (page) document.addEventListener("visibilitychange", hiding);
    return () => {
      clearInterval(every);
      if (page) document.removeEventListener("visibilitychange", hiding);
    };
  }, []);
}
