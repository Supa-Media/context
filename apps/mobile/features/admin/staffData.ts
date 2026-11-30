/**
 * Tex's staff figures, asked of Tex's own Worker (the Tex/Context split, 2026-11-30; `@supa-media/tex-contract`
 * `staffData.cjs`). The staff console used to ask Context's control plane (`texStats.report`); Tex's Worker answers
 * now, through the gateway's `STAFF_DATA_PATH`, with the person's own sign-in token as the bearer. Tex asks the control
 * plane whether that sign-in is staff and answers only then: `{ status: "ok", data }`, else `refused` / `unavailable`.
 */
import { useCallback, useEffect, useState } from "react";
import { useAuthToken } from "@convex-dev/auth/react";
import { STAFF_DATA_PATH } from "@context/shared/src/texContract/staffData.cjs";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { gatewayOriginFrom } from "../meetings/gateway";
import type { TexStats } from "@context/shared/src/texContract/staffData.cjs";
export type { TexStats };

const TIMEOUT_MS = 30_000;

/** One staff call: the answer's `data`, or a throw on anything but the contract's `ok`. */
export async function staffDataCall(
  fetcher: typeof fetch,
  mcpEndpoint: string,
  token: string | null | undefined,
  call: { op: "stats" | "spend" | "review_scores"; from?: number; to?: number; days?: number },
): Promise<unknown> {
  const origin = gatewayOriginFrom(mcpEndpoint);
  if (origin === null || !token) throw new Error("Tex's figures cannot be asked here");
  const response = await fetcher(`${origin}${STAFF_DATA_PATH}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(call),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as { status?: unknown; data?: unknown } | null;
  if (!response.ok || body?.status !== "ok" || body.data === null || typeof body.data !== "object") throw new Error(`Tex's figures: ${String(body?.status ?? response.status)}`);
  return body.data;
}

/** `texStats.report` as it was, asked of Tex: `{ from, to }` → the window's figures; throws when refused or down. */
export function useTexStatsReport(): (span: { from: number; to: number }) => Promise<TexStats> {
  const token = useAuthToken();
  return useCallback(
    (span: { from: number; to: number }) => staffDataCall((...a) => fetch(...a), MCP_ENDPOINT, token, { op: "stats", from: span.from, to: span.to }) as Promise<TexStats>,
    [token],
  );
}

/** A scored conversation as Tex keeps it: numbers and codes, naming nobody (`review_scores`). */
export type ReviewScore = { at: number; independence: number; signals?: string[] | null };

/** Handed back: the reviewer scored its independence 4 or below, or it said it could not do the task first. */
export function handedBackShare(reviews: ReadonlyArray<ReviewScore>): { share: number | null; reviewed: number } {
  const handed = reviews.filter((r) => r.independence <= 4 || (r.signals ?? []).includes("cant_first")).length;
  return { share: reviews.length === 0 ? null : handed / reviews.length, reviewed: reviews.length };
}

/** The share of the last `days` days' scored conversations handed back, asked of Tex; null until it answers or on error. */
export function useHandedBack(days: number): { share: number | null; reviewed: number } | null {
  const token = useAuthToken();
  const [got, setGot] = useState<{ days: number; value: { share: number | null; reviewed: number } | null } | null>(null);
  useEffect(() => {
    let live = true;
    staffDataCall((...a) => fetch(...a), MCP_ENDPOINT, token, { op: "review_scores", days }).then(
      (data) => live && setGot({ days, value: handedBackShare(((data as { reviews?: ReviewScore[] }).reviews ?? []).filter((r) => typeof r?.independence === "number")) }),
      () => live && setGot({ days, value: null }),
    );
    return () => {
      live = false;
    };
  }, [days, token]);
  return got?.days === days ? got.value : null;
}
