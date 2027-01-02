import { useEffect } from "react";
import { heldGrant } from "../agent/consoleGrantCache";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { timingsUrl } from "./timing/useSendTimings";
import { onVitals, returnVitals, takeVitals, vitalPlatform, vitalSession, vitalsWaiting } from "./vitals";

/** How soon a vital that could not be sent is tried again. Short: a launch may last only a few seconds. */
export const VITALS_RETRY_MS = 3_000;
/** How long after that, once the gateway has refused or not answered. */
export const VITALS_LATER_MS = 60_000;

/**
 * Sends what is held to the gateway, which writes it to Analytics Engine (`apps/mcp/src/observability/appTimings.js`).
 * It uses a grant the app already has and never asks for one. Answers how long to wait before another try, or null when
 * nothing is left to send. A repeat is harmless: the reader keeps one of each kind per launch.
 */
export async function sendVitals(url: string, token: string | null, send: typeof fetch = globalThis.fetch): Promise<number | null> {
  if (token === null) return vitalsWaiting() ? VITALS_RETRY_MS : null;
  const items = takeVitals();
  if (items.length === 0) return null;
  try {
    const response = await send(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ platform: vitalPlatform(), timings: [], vitals: { platform: vitalPlatform(), session: vitalSession(), items } }),
      keepalive: true,
    });
    if (response.status !== 401 && response.status < 500) return vitalsWaiting() ? 0 : null;
  } catch {
    // No server: put back below.
  }
  returnVitals(items);
  return VITALS_LATER_MS;
}

/** Sends the app's own vitals (`./vitals`) while someone is signed in. Mounted once, by `FeedbackHost`. */
export function useAppVitals(): void {
  useEffect(() => {
    const url = timingsUrl(MCP_ENDPOINT);
    if (url === null) return;
    let stopped = false;
    let sending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const drain = async () => {
      if (sending || stopped) return;
      sending = true;
      clearTimeout(timer);
      const wait = await sendVitals(url, heldGrant()?.accessToken ?? null);
      sending = false;
      if (wait !== null && !stopped) timer = setTimeout(() => void drain(), wait);
    };
    void drain();
    const stop = onVitals(() => void drain());
    return () => {
      stopped = true;
      clearTimeout(timer);
      stop();
    };
  }, []);
}
