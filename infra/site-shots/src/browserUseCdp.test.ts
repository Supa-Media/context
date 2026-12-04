/**
 * The CDP url a Browser Use browser comes with: driven only on the vendor's own host (#242, #243), over https (API
 * v4) through its /json/version, never followed elsewhere.
 */

import { describe, expect, it } from "vitest";
import { BrowseLedger } from "./browserUseLedger";
import { browseOnBrowserUse } from "./browserUseRoute";
import { VERSION_BODY_MAX, createBrowser } from "./browserUse";
import { AT, OWNER, SESSION, driveOk, kv, ledgerEnv, vendor } from "./browserUseTestKit";

describe("a CDP url Browser Use answers as https (v4)", () => {
  const BASE = "https://s1.cdp.browser-use.com/s/abc";
  const api = (version: (url: string) => Response) => {
    const seen: string[] = [];
    const base = vendor();
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/api/v4/browsers")) return Response.json({ id: SESSION, status: "active", cdpUrl: BASE }, { status: 201 });
      if (url.startsWith("https://s1.cdp.browser-use.com/")) return (seen.push(url), version(url));
      return await base.fetcher(input, init);
    }) as typeof fetch;
    return { fetcher, seen };
  };

  it("drives the browser at the DevTools endpoint its /json/version names", async () => {
    const vendorApi = api(() => Response.json({ webSocketDebuggerUrl: "wss://s1.cdp.browser-use.com/devtools/browser/xyz" }));
    const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, vendorApi.fetcher);
    expect(session).toEqual({ id: SESSION, cdpUrl: "wss://s1.cdp.browser-use.com/devtools/browser/xyz" });
    expect(vendorApi.seen).toEqual([`${BASE}/json/version`]);
  });

  it("uses the url itself as the socket when /json/version does not answer", async () => {
    const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api(() => new Response("no", { status: 404 })).fetcher);
    expect(session).toEqual({ id: SESSION, cdpUrl: "wss://s1.cdp.browser-use.com/s/abc" });
  });

  it("never follows a DevTools endpoint on another host, or one that is not wss", async () => {
    for (const elsewhere of ["wss://attacker.example/devtools/browser/xyz", "ws://s1.cdp.browser-use.com/devtools/browser/xyz", "ws://127.0.0.1:9222/devtools/browser/xyz"]) {
      const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api(() => Response.json({ webSocketDebuggerUrl: elsewhere })).fetcher);
      expect(session.cdpUrl).toBe("wss://s1.cdp.browser-use.com/s/abc");
    }
  });

  it("starts a browse on Browser Use, no longer 503", async () => {
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, api(() => new Response("no", { status: 404 })).fetcher, driveOk);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ provider: "browser-use", session: SESSION });
  });
});

describe("a CDP url on a host that is not Browser Use's", () => {
  const LOG: string[] = [];
  const created = (cdpUrl: string, version?: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
    const stops: string[] = [];
    const cdpFetches: Array<{ url: string; redirect: RequestInit["redirect"] }> = [];
    const base = vendor();
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/api/v4/browsers")) return Response.json({ id: SESSION, status: "active", cdpUrl }, { status: 201 });
      if (init?.method === "PATCH" && url.endsWith(`/api/v4/browsers/${SESSION}`)) stops.push(String(init.body));
      if (!url.startsWith("https://api.browser-use.com/")) {
        cdpFetches.push({ url, redirect: init?.redirect });
        return version ? await version(url, init) : Response.json({ webSocketDebuggerUrl: "wss://s1.cdp.browser-use.com/devtools/browser/xyz" });
      }
      return await base.fetcher(input, init);
    }) as typeof fetch;
    return { fetcher, stops, cdpFetches };
  };

  it("refuses a lookalike, a user, a port, localhost or an IP before any fetch, logs only the shape, and stops the browser", async () => {
    const log = console.log;
    console.log = (line: string) => void LOG.push(String(line));
    try {
      for (const cdpUrl of [
        "https://s1.cdp.evilbrowser-use.com/s3cr3t",
        "https://evilbrowser-use.com/s3cr3t",
        "https://browser-use.com.evil.example/s3cr3t",
        "https://s1.cdp.browser-use.com.evil.example/s3cr3t",
        "https://browser-use.com/s3cr3t",
        `https://user:s3cr3t${AT}s1.cdp.browser-use.com/x`,
        "https://s1.cdp.browser-use.com@evil.example/s3cr3t",
        "https://s1.cdp.browser-use.com:8443/s3cr3t",
        "wss://s1.cdp.browser-use.com:9222/s3cr3t",
        "https://localhost/s3cr3t",
        "https://localhost.browser-use.com:9222/s3cr3t",
        "wss://127.0.0.1:9222/s3cr3t",
        "https://169.254.169.254/s3cr3t",
        "https://[::1]/s3cr3t",
        "https://0x7f000001/s3cr3t",
      ]) {
        LOG.length = 0;
        const api = created(cdpUrl);
        await expect(createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api.fetcher)).rejects.toThrow(/^browser-use gave no session cdp_host$/);
        expect(api.cdpFetches, cdpUrl).toEqual([]);
        expect(api.stops, cdpUrl).toEqual([JSON.stringify({ action: "stop" })]);
        expect(LOG).toEqual([JSON.stringify({ event: "site_shots_browser_use_cdp_refused", shape: "cdp_host" })]);
      }
    } finally {
      console.log = log;
    }
  });

  it("the route says only the shape for such a url, never the host", async () => {
    const api = created("https://s1.cdp.evilbrowser-use.com/s3cr3t");
    const response = await browseOnBrowserUse(ledgerEnv(new BrowseLedger(kv())), "/browse", { owner: OWNER, steps: [{ do: "read" }] }, api.fetcher, driveOk);
    const body = await response.json();
    expect(body).toMatchObject({ error: "browser-use gave no session cdp_host" });
    expect(JSON.stringify(body)).not.toMatch(/s3cr3t|evil/);
  });

  it("asks /json/version with redirects refused, at the parsed origin and a fixed path", async () => {
    const api = created("https://S1.CDP.Browser-Use.com/s/abc/?q=1#frag");
    const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api.fetcher);
    expect(api.cdpFetches).toEqual([{ url: "https://s1.cdp.browser-use.com/s/abc/json/version", redirect: "error" }]);
    expect(session.cdpUrl).toBe("wss://s1.cdp.browser-use.com/devtools/browser/xyz");
  });

  it("does not follow a cross-host redirect from /json/version", async () => {
    // With `redirect: "error"`, fetch rejects a redirect rather than following it.
    const api = created("https://s1.cdp.browser-use.com/s/abc", (_url, init) => {
      if (init?.redirect !== "manual" && init?.redirect !== "error") return Response.json({ webSocketDebuggerUrl: "wss://evil.example/devtools/browser/xyz" });
      if (init.redirect === "error") throw new TypeError("redirect mode is error");
      return new Response(null, { status: 302, headers: { location: "https://evil.example/json/version" } });
    });
    const session = await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api.fetcher);
    expect(api.cdpFetches.map((entry) => entry.url)).toEqual(["https://s1.cdp.browser-use.com/s/abc/json/version"]);
    expect(session.cdpUrl).toBe("wss://s1.cdp.browser-use.com/s/abc");
  });

  it("does not read a /json/version body over the cap, declared or streamed", async () => {
    const big = JSON.stringify({ webSocketDebuggerUrl: "wss://s1.cdp.browser-use.com/devtools/browser/big", pad: "x".repeat(VERSION_BODY_MAX) });
    const declared = created("https://s1.cdp.browser-use.com/s/abc", () => new Response(big, { headers: { "content-length": String(big.length) } }));
    expect((await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, declared.fetcher)).cdpUrl).toBe("wss://s1.cdp.browser-use.com/s/abc");
    let pulled = 0;
    const streamed = created("https://s1.cdp.browser-use.com/s/abc", () => {
      const chunk = new TextEncoder().encode("x".repeat(1024));
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          if (pulled > 1000) controller.close();
          else controller.enqueue(chunk);
        },
      });
      return new Response(stream);
    });
    expect((await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, streamed.fetcher)).cdpUrl).toBe("wss://s1.cdp.browser-use.com/s/abc");
    expect(pulled).toBeLessThan(10);
  });

  it("still drives a Browser Use host: wss as it is, and https through /json/version", async () => {
    for (const host of ["s1.cdp.browser-use.com", "s1.cdp1.browser-use.com", "s1.free-cdp0.browser-use.com"]) {
      const wss = created(`wss://${host}/devtools/browser/abc`);
      expect(await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, wss.fetcher)).toEqual({ id: SESSION, cdpUrl: `wss://${host}/devtools/browser/abc` });
      expect(wss.cdpFetches).toEqual([]);
      const https = created(`https://${host}`, () => Response.json({ webSocketDebuggerUrl: `wss://${host}/devtools/browser/xyz` }));
      expect(await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, https.fetcher)).toEqual({ id: SESSION, cdpUrl: `wss://${host}/devtools/browser/xyz` });
      expect(https.stops).toEqual([]);
    }
  });

  it("never takes a DevTools endpoint with a user or a port, even on the same host", async () => {
    for (const named of [`wss://u:p${AT}s1.cdp.browser-use.com/devtools/browser/xyz`, "wss://s1.cdp.browser-use.com:9222/devtools/browser/xyz"]) {
      const api = created("https://s1.cdp.browser-use.com/s/abc", () => Response.json({ webSocketDebuggerUrl: named }));
      expect((await createBrowser({ BROWSER_USE_API_KEY: "bu_test_key" }, 15, OWNER, api.fetcher)).cdpUrl).toBe("wss://s1.cdp.browser-use.com/s/abc");
    }
  });
});
