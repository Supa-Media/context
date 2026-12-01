/**
 * Staff switching one Tex chat between production and staging from the console's People page (Sayo, 2026-12-01;
 * `@supa-media/tex-contract` `lineRoutes.cjs`). Tex's Worker answers through the gateway's `LINE_ROUTES_PATH`, with
 * the person's own sign-in token as the bearer, exactly as Tex's figures do (`staffData.ts`). Tex checks the sign-in
 * is staff, records who switched in its audit, keeps its roster guard, and tells the chat in one line when it moves.
 */
import { LINE_ROUTES_PATH, type LineRouteList, type LineRouteRequest, type LineRouteSwitch } from "@context/shared/src/texContract/lineRoutes.cjs";
import { gatewayOriginFrom } from "../meetings/gateway";
export type { LineRoute, LineRouteList, LineRouteSwitch, LineRouteTarget } from "@context/shared/src/texContract/lineRoutes.cjs";

const TIMEOUT_MS = 30_000;

/** What the console says when Tex's Worker gave no answer it can use. */
export const LINE_ROUTES_DOWN = "Tex's line could not be reached just now.";

/** One call: Tex's `data` (`{ ok, ... }`), or `{ ok: false, error }` for a refusal or a door that is down. Never throws. */
// eslint-disable-next-line no-redeclare -- a TypeScript overload, not a second function
export async function lineRoutesCall(fetcher: typeof fetch, mcpEndpoint: string, token: string | null | undefined, call: { op: "list" }): Promise<LineRouteList>;
// eslint-disable-next-line no-redeclare -- a TypeScript overload, not a second function
export async function lineRoutesCall(fetcher: typeof fetch, mcpEndpoint: string, token: string | null | undefined, call: LineRouteRequest): Promise<LineRouteSwitch>;
export async function lineRoutesCall(fetcher: typeof fetch, mcpEndpoint: string, token: string | null | undefined, call: LineRouteRequest): Promise<LineRouteList | LineRouteSwitch> {
  const origin = gatewayOriginFrom(mcpEndpoint);
  if (origin === null || !token) return { ok: false, error: LINE_ROUTES_DOWN };
  try {
    const response = await fetcher(`${origin}${LINE_ROUTES_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(call),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => null)) as { status?: unknown; data?: unknown } | null;
    if (body?.status === "refused") return { ok: false, error: "Tex says this sign-in isn't staff." };
    const data = body?.status === "ok" ? (body.data as { ok?: unknown; error?: unknown } | null) : null;
    if (data === null || typeof data !== "object" || typeof data.ok !== "boolean") return { ok: false, error: LINE_ROUTES_DOWN };
    if (data.ok === false) return { ok: false, error: typeof data.error === "string" && data.error !== "" ? data.error : LINE_ROUTES_DOWN };
    return data as LineRouteList | LineRouteSwitch;
  } catch {
    return { ok: false, error: LINE_ROUTES_DOWN };
  }
}
