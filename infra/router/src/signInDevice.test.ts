import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { DEVICE_COOKIE, deviceFromCookie, deviceLabel } from "./signInDevice";

/**
 * Sign-in alerts step 2 (SUPA-5): the web's device id lives only in an
 * httpOnly cookie scoped to `/sign-in/device`, minted by the control plane,
 * and never shown to page script, analytics or any other address.
 */

const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const ENV = { CONVEX_ORIGIN: "https://example-deployment.convex.site" };
const ISSUED = "b".repeat(43);
const TOKEN = "Bearer header.claims.signature-abcdefghij";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

let seen: Request[];
let convexAnswers: () => unknown;
beforeEach(() => {
  seen = [];
  convexAnswers = () => ({ status: "success", value: { device: ISSUED } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    seen.push(request);
    if (request.url.endsWith("/api/action")) return new Response(JSON.stringify(convexAnswers()), { status: 200 });
    return new Response("app", { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

function report(headers: Record<string, string> = {}, method = "POST") {
  return new Request("https://context.lc/sign-in/device", {
    method,
    headers: { Authorization: TOKEN, "User-Agent": MAC_CHROME, Cookie: "other=keep-out", ...headers },
  });
}

describe("POST /sign-in/device", () => {
  it("forwards the token, the cookie's id and a coarse label to Convex, and nothing else", async () => {
    const response = await worker.fetch(report({ Cookie: `other=keep-out; ${DEVICE_COOKIE}=${"a".repeat(43)}` }), ENV, CTX);
    expect(response.status).toBe(200);
    expect(seen).toHaveLength(1);
    const sent = seen[0]!;
    expect(sent.url).toBe("https://example-deployment.convex.cloud/api/action");
    expect(sent.headers.get("Authorization")).toBe(TOKEN);
    expect(sent.headers.get("Cookie")).toBeNull();
    expect(sent.headers.get("User-Agent")).not.toBe(MAC_CHROME);
    expect(JSON.parse(await sent.text())).toEqual({
      path: "functions/signInAlerts:reportDevice",
      args: { device: "a".repeat(43), label: "Chrome on Mac" },
      format: "json",
    });
  });

  it("sets the issued id as an httpOnly, Secure, SameSite=Strict cookie scoped to this path for 90 days, and never in the body", async () => {
    const response = await worker.fetch(report(), ENV, CTX);
    const cookie = response.headers.get("Set-Cookie")!;
    expect(cookie).toContain(`${DEVICE_COOKIE}=${ISSUED}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/sign-in/device;");
    expect(cookie).toContain(`Max-Age=${90 * 24 * 60 * 60}`);
    expect(cookie).not.toMatch(/Domain=/i);
    const body = await response.text();
    expect(body).toBe('{"recorded":true}');
    expect(body).not.toContain(ISSUED);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sets nothing while the control plane's flag is off", async () => {
    convexAnswers = () => ({ status: "success", value: {} });
    const response = await worker.fetch(report(), ENV, CTX);
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await response.json()).toEqual({ recorded: false });
  });

  it("sends no id it did not get from the cookie, and drops a malformed one", async () => {
    await worker.fetch(report({ Cookie: `${DEVICE_COOKIE}=Mozilla/5.0` }), ENV, CTX);
    expect(JSON.parse(await seen[0]!.text()).args).toEqual({ label: "Chrome on Mac" });
  });

  it("refuses a signed-out caller, anything but POST, and an unconfigured origin, without calling Convex", async () => {
    expect((await worker.fetch(report({ Authorization: "" }), ENV, CTX)).status).toBe(401);
    expect((await worker.fetch(report({}, "GET"), ENV, CTX)).status).toBe(405);
    expect((await worker.fetch(report(), {}, CTX)).status).toBe(503);
    expect((await worker.fetch(report(), { CONVEX_ORIGIN: "https://elsewhere.example" }, CTX)).status).toBe(503);
    expect(seen).toHaveLength(0);
  });

  it("sets no cookie when Convex fails or answers something that is not an id", async () => {
    convexAnswers = () => ({ status: "error", errorMessage: "nope" });
    expect((await worker.fetch(report(), ENV, CTX)).headers.get("Set-Cookie")).toBeNull();
    convexAnswers = () => ({ status: "success", value: { device: "x; Domain=evil.example" } });
    expect((await worker.fetch(report(), ENV, CTX)).headers.get("Set-Cookie")).toBeNull();
  });
});

describe("the label", () => {
  it("is a browser and a system from a fixed list, nothing more of the user agent", () => {
    expect(deviceLabel(MAC_CHROME)).toBe("Chrome on Mac");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/133.0")).toBe("Firefox on Windows");
    expect(deviceLabel(null)).toBe("Browser");
  });

  it("the cookie reader finds only our cookie", () => {
    expect(deviceFromCookie(`a=1; ${DEVICE_COOKIE}=${ISSUED}; b=2`)).toBe(ISSUED);
    expect(deviceFromCookie("a=1")).toBeNull();
  });
});
