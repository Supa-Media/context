import { describe, expect, test } from "@jest/globals";
/**
 * The staff console's Tex figures, asked of Tex's Worker through the gateway (the Tex/Context split, 2026-11-30;
 * `features/admin/staffData.ts`): the person's own sign-in token as the bearer, the contract's path, and only the
 * contract's `ok` answer is figures.
 */
import { handedBackShare, staffDataCall } from "../features/admin/staffData";

const answering = (status: number, body: unknown) => {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = (async (url: string, init: RequestInit) => (sent.push({ url, init }), new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;
  return { fetcher, sent };
};

describe("Tex's staff figures", () => {
  test("asks the gateway's staff path with the sign-in token, and answers the data", async () => {
    const a = answering(200, { status: "ok", data: { configured: false } });
    expect(await staffDataCall(a.fetcher, "https://mcp.example.invalid/mcp", "signin-token-fake", { op: "stats", from: 1, to: 2 })).toEqual({ configured: false });
    expect(a.sent[0]!.url).toBe("https://mcp.example.invalid/tex/staff-data");
    expect(new Headers(a.sent[0]!.init.headers).get("authorization")).toBe("Bearer signin-token-fake");
    expect(JSON.parse(String(a.sent[0]!.init.body))).toEqual({ op: "stats", from: 1, to: 2 });
  });

  test("a refusal, Tex down, no token or no gateway is a throw, never figures", async () => {
    await expect(staffDataCall(answering(403, { status: "refused" }).fetcher, "https://mcp.example.invalid/mcp", "t", { op: "stats" })).rejects.toThrow();
    await expect(staffDataCall(answering(503, { status: "unavailable" }).fetcher, "https://mcp.example.invalid/mcp", "t", { op: "stats" })).rejects.toThrow();
    const none = answering(200, { status: "ok", data: {} });
    await expect(staffDataCall(none.fetcher, "https://mcp.example.invalid/mcp", null, { op: "stats" })).rejects.toThrow();
    await expect(staffDataCall(none.fetcher, "not a url", "t", { op: "stats" })).rejects.toThrow();
    expect(none.sent).toEqual([]);
  });
});

describe("hand-backs from Tex's own scores", () => {
  test("independence 4 or below, or 'could not first', is handed back; none scored is no figure", () => {
    expect(handedBackShare([{ at: 1, independence: 4 }, { at: 2, independence: 8, signals: ["cant_first"] }, { at: 3, independence: 9 }, { at: 4, independence: 5, signals: [] }])).toEqual({ share: 0.5, reviewed: 4 });
    expect(handedBackShare([])).toEqual({ share: null, reviewed: 0 });
  });
});
