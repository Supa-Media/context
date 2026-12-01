import { describe, expect, it } from "@jest/globals";
/**
 * Staff switching a Tex chat between production and staging, asked of Tex's Worker through the gateway
 * (`features/admin/lineRoutes.ts`): the sign-in token as the bearer, the contract's path, and every answer that is
 * not Tex's own data turned into a sentence, never a throw.
 */
import { LINE_ROUTES_DOWN, lineRoutesCall } from "../features/admin/lineRoutes";

describe("lineRoutesCall", () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it("sends the sign-in as the bearer to the gateway's door, and hands back Tex's data", async () => {
    const seen: Array<[string, RequestInit | undefined]> = [];
    const fetcher = (async (url: string, init?: RequestInit) => (seen.push([url, init]), new Response(JSON.stringify({ status: "ok", data: { ok: true, routes: [] } })))) as unknown as typeof fetch;
    expect(await lineRoutesCall(fetcher, "https://mcp.example.test/mcp", "tok", { op: "list" })).toEqual({ ok: true, routes: [] });
    expect(seen[0]![0]).toBe("https://mcp.example.test/tex/line-routes");
    expect((seen[0]![1]!.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });
  it("turns a refusal, a down door or no sign-in into a sentence, never a throw", async () => {
    expect(await lineRoutesCall(reply(403, { status: "refused" }), "https://mcp.example.test/mcp", "tok", { op: "list" })).toEqual({ ok: false, error: "Tex says this sign-in isn't staff." });
    expect(await lineRoutesCall(reply(503, { status: "unavailable" }), "https://mcp.example.test/mcp", "tok", { op: "list" })).toEqual({ ok: false, error: LINE_ROUTES_DOWN });
    expect(await lineRoutesCall(reply(200, { status: "ok", data: { ok: false, error: "Not on the roster." } }), "https://mcp.example.test/mcp", "tok", { op: "list" })).toEqual({ ok: false, error: "Not on the roster." });
    expect(await lineRoutesCall(reply(200, {}), "https://mcp.example.test/mcp", null, { op: "list" })).toEqual({ ok: false, error: LINE_ROUTES_DOWN });
  });
});
