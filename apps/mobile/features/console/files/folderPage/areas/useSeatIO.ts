/** The delegate bar's reads and sets (`DelegateBar.tsx`): `POST /files/seat` with the console grant (`live/seatRoute.js`). */

import type { Id } from "@context/convex/_generated/dataModel";
import { useMemo, useRef } from "react";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { askMailGatewayFor } from "../../../mailPage/useMailNotes";
import { MCP_ENDPOINT } from "../../../placeholderData";
import type { SeatField, SeatIO, SeatState } from "./DelegateBar";

/** `POST /files/seat` beside the MCP endpoint, or null for one this build cannot reach. */
export function seatUrl(mcpEndpoint: string): string | null {
  try {
    const parsed = new URL(mcpEndpoint);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}/files/seat`;
  } catch {
    return null;
  }
}

/** The gateway's answer as the bar reads it, or null for anything else. */
export function seatStateOf(body: unknown): SeatState | null {
  if (body === null || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  if (raw.kind !== "seat" || typeof raw.on !== "boolean") return null;
  if (!raw.on) return { on: false };
  const word = (value: unknown) => (typeof value === "string" ? value : "");
  const bots = Array.isArray(raw.bots)
    ? raw.bots.flatMap((bot) => (bot !== null && typeof bot === "object" && typeof bot.name === "string" && typeof bot.mail === "string" ? [{ name: bot.name, mail: bot.mail }] : []))
    : [];
  return { on: true, seat: word(raw.seat), dead_letter: word(raw.dead_letter), bots };
}

/**
 * The seat route walks the reader's own bot cards, so on a cold console load it can pass the mail
 * routes' 8 s budget: the desktop bar's asks were cancelled at 8 s while the phone's answered 200.
 * Give it its own budget, and retry a failed ask. A real `on: false` is an answer, never retried;
 * a 401/403 is the console grant's answer, which a retry cannot change, so it is final too.
 */
export const SEAT_TIMEOUT_MS = 20_000;

/**
 * Why the seat couldn't be read, as the bar says it. The bar used to hide on a failed read, so a grant the gateway
 * turned away read as the bar being gone (Seyi, 2026-12-13: "it looks like it reverted"). Only a real `on: false`
 * hides it now.
 */
export function seatFailure(status: number | null): SeatState {
  const why =
    status === 401 || status === 403
      ? `Context didn't accept this sign-in (${status}). Sign out and back in.`
      : status === null
        ? "Context didn't answer. Reload to try again."
        : `Context answered ${status}. Reload to try again.`;
  return { on: false, failed: why };
}

export async function loadSeatState(
  ask: () => Promise<{ status: number; body: unknown } | null>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  attempts = 3,
): Promise<SeatState> {
  let last: number | null = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const answer = await ask().catch(() => null);
    if (answer !== null && (answer.status === 401 || answer.status === 403)) return seatFailure(answer.status);
    const state = seatStateOf(answer?.body ?? null);
    if (state !== null) return state;
    last = answer === null ? null : answer.status;
    if (attempt + 1 < attempts) await wait(400 * (attempt + 1));
  }
  return seatFailure(last);
}

export function useSeatIO(workspaceId: string | undefined): SeatIO | undefined {
  const latest = useConsoleGrant();
  const grant = useRef(latest);
  grant.current = latest;
  return useMemo(() => {
    const url = seatUrl(MCP_ENDPOINT);
    if (workspaceId === undefined || url === null) return undefined;
    const id = workspaceId as Id<"workspaces">;
    const token = async (refresh: false | { rejected: string }) => (await grant.current({ workspaceId: id }, refresh)).accessToken;
    return {
      load: () => loadSeatState(() => askMailGatewayFor({ url, token, body: {}, timeoutMs: SEAT_TIMEOUT_MS })),
      set: async (field: SeatField, bot: string | null) => {
        const answer = await askMailGatewayFor({ url, token, body: { [field]: bot }, timeoutMs: SEAT_TIMEOUT_MS }).catch(() => null);
        const state = answer?.status === 200 ? seatStateOf(answer.body) : null;
        if (state !== null) return state;
        const said = answer?.body !== null && typeof answer?.body === "object" ? (answer.body as { message?: unknown }).message : undefined;
        return { error: typeof said === "string" ? said : "The seat could not be saved. Try again." };
      },
    };
  }, [workspaceId]);
}
