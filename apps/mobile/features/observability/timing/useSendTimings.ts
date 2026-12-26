import { useEffect } from "react";
import { Platform } from "react-native";
import { heldGrant } from "../../agent/consoleGrantCache";
import { MCP_ENDPOINT } from "../../console/placeholderData";
import { MAX_HELD, returnTimings, takeTimings, timingPlatform, type Timing } from "./queue";

/** How often what is held is sent, and the most one request carries (`MAX_TIMINGS` on the gateway). */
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
 * Sends all that is held, in as many requests as it takes (one busy minute holds more than one carries), all begun
 * at once so they leave before a closing tab does. It uses a grant the app already has and never asks for one, because
 * each is counted against the hour's limit. With none, the timings wait. A request that found no server is put back;
 * a refused one is dropped.
 */
export async function sendTimings(url: string, token: string | null, send: typeof fetch = globalThis.fetch): Promise<void> {
  if (token === null) return;
  // All taken before any is sent: one put back at once must not be taken again in the same pass.
  const held = takeTimings(MAX_HELD);
  const requests: Promise<void>[] = [];
  for (let at = 0; at < held.length; at += PER_SEND) requests.push(sendOne(url, token, held.slice(at, at + PER_SEND), send));
  await Promise.all(requests);
}

async function sendOne(url: string, token: string, timings: Timing[], send: typeof fetch): Promise<void> {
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
