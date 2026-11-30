import { describe, expect, test } from "@jest/globals";
/**
 * Settings → Feedback's Tex switch, asked of Tex's Worker through the gateway (the Tex/Context split, 2026-11-30;
 * `features/feedback/texSharing.ts`). Only the contract's `ok` answer moves the switch; anything else is "could not".
 */
import { texSharingCall, texSharingRoute } from "../features/feedback/texSharing";
import type { ChatPoster } from "../features/tex/chat/appChatRequest";

const poster = (status: number, body: unknown) => {
  const sent: unknown[] = [];
  const post: ChatPoster = async (b) => (sent.push(b), { status, body, contentType: "application/json" });
  return { post, sent };
};

describe("the Tex sharing switch, asked of Tex", () => {
  test("the route is the gateway's origin and the contract's path", () => {
    expect(texSharingRoute("https://mcp.example.invalid/mcp")).toBe("https://mcp.example.invalid/tex/feedback-sharing");
    expect(texSharingRoute("not a url")).toBeNull();
  });

  test("asking sends nothing but asks; a change sends only share", async () => {
    const asked = poster(200, { status: "ok", data: { sharing: true, changed: false } });
    expect(await texSharingCall(asked.post)).toBe(true);
    expect(asked.sent).toEqual([{}]);
    const set = poster(200, { status: "ok", data: { sharing: false, changed: true } });
    expect(await texSharingCall(set.post, false)).toBe(false);
    expect(set.sent).toEqual([{ share: false }]);
  });

  test("a refusal, an unreachable Tex, a network failure or any other shape is null", async () => {
    expect(await texSharingCall(poster(403, { status: "refused" }).post)).toBeNull();
    expect(await texSharingCall(poster(503, { status: "unavailable" }).post)).toBeNull();
    expect(await texSharingCall(poster(200, { status: "ok", data: { sharing: "yes" } }).post)).toBeNull();
    expect(await texSharingCall(async () => null)).toBeNull();
  });
});
