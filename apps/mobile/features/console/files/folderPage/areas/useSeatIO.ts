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
      load: async () => seatStateOf((await askMailGatewayFor({ url, token, body: {} }).catch(() => null))?.body ?? null),
      set: async (field: SeatField, bot: string | null) => {
        const answer = await askMailGatewayFor({ url, token, body: { [field]: bot } }).catch(() => null);
        const state = answer?.status === 200 ? seatStateOf(answer.body) : null;
        if (state !== null) return state;
        const said = answer?.body !== null && typeof answer?.body === "object" ? (answer.body as { message?: unknown }).message : undefined;
        return { error: typeof said === "string" ? said : "The seat could not be saved. Try again." };
      },
    };
  }, [workspaceId]);
}
