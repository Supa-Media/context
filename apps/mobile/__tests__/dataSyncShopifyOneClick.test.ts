/**
 * @jest-environment jsdom
 */

/**
 * Shopify's one-click in the app (`features/console/files/data/`): the form that names the store and goes to Shopify's
 * approve page in the same tab, the page Shopify sends the owner back to, the install page Shopify opens after an
 * install from its side, the calls that finish or claim it with the gateway, and the way back to the store's own app
 * when this deployment has no Shopify app yet.
 *
 * The properties with teeth: Shopify's return is read only when it carries Shopify's signed fields; the essential
 * OAuth is a full-page redirect, never a popup or a cross-tab channel; an install begun on Shopify keeps a nonce and
 * then only a pending install in this tab, never the code; the one-click never asks for a client ID or secret and
 * never writes one; falling back to the store's own app connects into the folder the one-click already made.
 *
 * SABOTAGE (confirmed, reverted): accept a return without `hmac` in `shopifyReturnOf` → "reads Shopify's return" fails;
 * drop `made` from `appFolderFiles` → "the fallback connects into the folder already made" fails; let the
 * start call accept any https URL → "start and finish each send only their own fields" fails; bring back a
 * `window.open` in `useDataMaking.tsx` → "the approve page is a full-page redirect" fails; let `shopifyLaunchOf`
 * accept a query without `hmac` → "the install page asks the gateway only with Shopify's signed launch" fails; drop
 * the age check in `recall` → "…a remembered step goes stale" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement as h, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
}));

import { ThemeProvider } from "../features/design/theme";
import { ConnectSourceDialog } from "../features/console/files/data/ConnectSource";
import { appFolderFiles, type AppSourceFiles } from "../features/console/files/data/dataWrites";
import {
  goToShopify,
  NO_SHOPIFY_APP,
  recalledShopifyConnect,
  recalledShopifyInstall,
  rememberShopifyConnect,
  rememberShopifyInstall,
  SHOPIFY_INSTALL_KEY,
  shopifyCallbackStep,
  shopifyTargets,
  shopifyCalls,
  shopifyInstallWaitsFor,
  shopifyLaunchOf,
  shopifyPublicCalls,
  shopifyReturnOf,
  type ShopifyFlow,
} from "../features/console/files/data/shopifySync";
import { beginShopifyInstall } from "../features/console/files/data/ShopifyInstallScreen";

let roots: { root: Root; node: HTMLElement }[] = [];
beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  for (const { root, node } of roots) {
    act(() => root.unmount());
    node.remove();
  }
  roots = [];
});

async function mount(element: ReactElement): Promise<HTMLElement> {
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  roots.push({ root, node });
  await act(async () => {
    root.render(h(ThemeProvider, { scheme: "light", children: element }));
  });
  return node;
}
const find = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function press(id: string) {
  const element = find(id);
  if (element === null) throw new Error(`no ${id}`);
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
function type(id: string, text: string) {
  const at = find(id);
  const field = (at instanceof HTMLInputElement ? at : (at?.querySelector("input") ?? null)) as HTMLInputElement | null;
  if (field === null) throw new Error(`no field ${id}`);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const valueOf = (id: string) => ((find(id) instanceof HTMLInputElement ? find(id) : find(id)?.querySelector("input")) as HTMLInputElement | null)?.value;
const json = (body: unknown, status = 200) => ({ status, json: async () => JSON.parse(JSON.stringify(body)) as unknown }) as unknown as Response;

const HMAC = "ab".repeat(32);
const RETURN = `code=oneTimeCode123&hmac=${HMAC}&shop=your-store.myshopify.com&state=abc.def&timestamp=1700000000`;

describe("the window Shopify sends the owner back to", () => {
  test("reads Shopify's return only when it carries a code, a state and Shopify's signature", () => {
    expect(shopifyReturnOf(`?${RETURN}`)).toBe(RETURN);
    expect(shopifyReturnOf(RETURN.replace(`hmac=${HMAC}&`, ""))).toBeNull();
    expect(shopifyReturnOf(RETURN.replace("state=abc.def&", ""))).toBeNull();
    expect(shopifyReturnOf(RETURN.replace("oneTimeCode123", "x y"))).toBeNull();
    expect(shopifyReturnOf(RETURN.replace(HMAC, "zz"))).toBeNull();
    expect(shopifyReturnOf(`${RETURN}&pad=${"a".repeat(5000)}`)).toBeNull();
  });

});

describe("the approve page is a full-page redirect", () => {
  const source = (file: string) => readFileSync(join(__dirname, "../features/console/files/data", file), "utf8");
  test("no popup and no cross-tab channel anywhere in Shopify's connect", () => {
    for (const file of ["shopifySync.ts", "useDataMaking.tsx", "ShopifyCallbackScreen.tsx", "ShopifyInstallScreen.tsx", "ShopifyConnect.tsx"]) {
      expect(`${file}: ${/window\.open\(|BroadcastChannel|postMessage/.test(source(file))}`).toBe(`${file}: false`);
    }
  });

  test("goToShopify leaves in this same tab", () => {
    const went: string[] = [];
    goToShopify("https://your-store.myshopify.com/admin/oauth/authorize?client_id=c", (url) => went.push(url));
    expect(went).toEqual(["https://your-store.myshopify.com/admin/oauth/authorize?client_id=c"]);
  });

  test("a Connect begun in Context remembers its workspace and folder for the callback, and nothing secret", () => {
    rememberShopifyConnect({ workspaceId: "w1", slug: "acme", folder: "data/shopify" });
    expect(recalledShopifyConnect()).toEqual({ workspaceId: "w1", slug: "acme", folder: "data/shopify" });
    expect(window.sessionStorage.getItem("context-shopify-connect")).not.toMatch(/code|token|hmac/);
  });

  test("the callback asks the gateway with Shopify's return, or resumes a pending install, or says nothing was approved", () => {
    rememberShopifyInstall({ nonce: "n".repeat(43) });
    expect(shopifyCallbackStep(`?${RETURN}`)).toEqual({ kind: "ask", query: RETURN, nonce: "n".repeat(43) });
    rememberShopifyInstall({ pending: "p.q", store: "your-store.myshopify.com" });
    expect(shopifyCallbackStep("")).toEqual({ kind: "pending", store: "your-store.myshopify.com" });
    window.sessionStorage.clear();
    expect(shopifyCallbackStep("?error=access_denied")).toEqual({ kind: "cancelled" });
  });
});

describe("installed from Shopify", () => {
  const LAUNCH = `hmac=${HMAC}&host=YWRtaW4&shop=your-store.myshopify.com&timestamp=1700000000`;

  test("the install page asks the gateway only with Shopify's signed launch, keeps a nonce, and goes to the approve page", async () => {
    expect(shopifyLaunchOf(`?${LAUNCH}`)).toBe(LAUNCH);
    expect(shopifyLaunchOf(LAUNCH.replace(`hmac=${HMAC}&`, ""))).toBeNull();
    expect(shopifyLaunchOf(LAUNCH.replace("your-store.myshopify.com", "evil.example.com"))).toBeNull();
    expect(shopifyLaunchOf(`${LAUNCH}&code=abcdefgh123`)).toBeNull();
    const asked: { query: string; nonce: string }[] = [];
    const went: string[] = [];
    const calls = { install: async (query: string, nonce: string) => (asked.push({ query, nonce }), { url: "https://your-store.myshopify.com/admin/oauth/authorize?state=s" }), back: async () => "context" as const };
    expect(await beginShopifyInstall(`?${LAUNCH}`, { calls, assign: (url) => went.push(url) })).toBeNull();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.query).toBe(LAUNCH);
    expect(asked[0]!.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(recalledShopifyInstall()?.nonce).toBe(asked[0]!.nonce);
    expect(went).toEqual(["https://your-store.myshopify.com/admin/oauth/authorize?state=s"]);
    expect(typeof (await beginShopifyInstall("", { calls, assign: (url) => went.push(url) }))).toBe("string");
    expect(asked).toHaveLength(1);
  });

  test("the public calls send only their own fields to the gateway's origin, and read its three answers", async () => {
    const sent: { url: string; body: unknown }[] = [];
    let answer: unknown = { url: "https://your-store.myshopify.com/admin/oauth/authorize?state=s" };
    const fetchImpl = (async (url: string, init: RequestInit) => (sent.push({ url, body: JSON.parse(String(init.body)) }), json(answer))) as unknown as typeof fetch;
    const calls = shopifyPublicCalls({ mcpEndpoint: "https://mcp.example.test/mcp", fetchImpl });
    expect(await calls.install(LAUNCH, "n")).toEqual({ url: "https://your-store.myshopify.com/admin/oauth/authorize?state=s" });
    answer = { url: "https://evil.example/admin/oauth/authorize?x" };
    expect(typeof (await calls.install(LAUNCH, "n"))).toBe("string");
    answer = { context: true };
    expect(await calls.back(RETURN, undefined)).toBe("context");
    answer = { pending: "p.q", store: "your-store.myshopify.com" };
    expect(await calls.back(RETURN, "n")).toEqual({ pending: "p.q", store: "your-store.myshopify.com" });
    expect(sent.map((one) => one.url)).toEqual(["https://mcp.example.test/shopify/install", "https://mcp.example.test/shopify/install", "https://mcp.example.test/shopify/return", "https://mcp.example.test/shopify/return"]);
    expect(sent.map((one) => one.body)).toEqual([{ query: LAUNCH, nonce: "n" }, { query: LAUNCH, nonce: "n" }, { query: RETURN }, { query: RETURN, nonce: "n" }]);
  });

  test("an install's return keeps only the pending install, and the workspace picked; a remembered step goes stale", () => {
    rememberShopifyInstall({ pending: "p.q", store: "your-store.myshopify.com", workspaceId: "w1" });
    const held = window.sessionStorage.getItem(SHOPIFY_INSTALL_KEY) ?? "";
    expect(held).not.toMatch(/nonce|code|hmac|token/);
    expect(shopifyInstallWaitsFor("w1")).toBe(true);
    expect(shopifyInstallWaitsFor("w2")).toBe(false);
    const later = Date.now() + 31 * 60_000;
    const spy = jest.spyOn(Date, "now").mockReturnValue(later);
    try {
      expect(recalledShopifyInstall()).toBeNull();
      expect(window.sessionStorage.getItem(SHOPIFY_INSTALL_KEY)).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  test("only shared workspaces the person owns are offered", () => {
    const rows = [
      { workspaceId: "a", slug: "a", displayName: "A", kind: "shared", role: "owner" },
      { workspaceId: "b", slug: "b", displayName: "B", kind: "shared", role: "editor" },
      { workspaceId: "c", slug: "c", displayName: "C", kind: "personal", role: "owner" },
    ];
    expect(shopifyTargets(rows).map((one) => one.slug)).toEqual(["a"]);
    expect(shopifyTargets(undefined)).toEqual([]);
  });
});

describe("Shopify's calls and files", () => {
  test("start and finish each send only their own fields; an approve page off the store is refused", async () => {
    const sent: unknown[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      sent.push(body);
      if (body.op === "shopify_start") return json({ url: "https://your-store.myshopify.com/admin/oauth/authorize?client_id=c&state=s" });
      return json({ app: "shopify", armed: true });
    }) as unknown as typeof fetch;
    const calls = shopifyCalls({ url: "https://mcp.example.test/@acme/files/data-sync", workspaceId: "w1", token: async () => "t", fetchImpl });
    expect(await calls.start("data/shopify/about.md", "your-store")).toEqual({ url: "https://your-store.myshopify.com/admin/oauth/authorize?client_id=c&state=s" });
    expect(await calls.finish(RETURN)).toBeNull();
    expect(await calls.claim("data/shopify/about.md", "p.q")).toBeNull();
    expect(sent).toEqual([
      { workspaceId: "w1", op: "shopify_start", about: "data/shopify/about.md", store: "your-store" },
      { workspaceId: "w1", op: "shopify_finish", query: RETURN },
      { workspaceId: "w1", op: "shopify_claim", about: "data/shopify/about.md", pending: "p.q" },
    ]);
    const elsewhere = shopifyCalls({ url: "https://x.test/@a/files/data-sync", workspaceId: "w1", token: async () => "t", fetchImpl: (async () => json({ url: "https://evil.example/admin/oauth/authorize?x" })) as unknown as typeof fetch });
    expect(typeof (await elsewhere.start("data/shopify/about.md", "s"))).toBe("string");
    expect(await elsewhere.start("data/shopify/about.md", "s")).not.toBe(NO_SHOPIFY_APP);
    const none = shopifyCalls({ url: "https://x.test/@a/files/data-sync", workspaceId: "w1", token: async () => "t", fetchImpl: (async () => json({ error: "not_available" }, 501)) as unknown as typeof fetch });
    expect(await none.start("data/shopify/about.md", "s")).toBe(NO_SHOPIFY_APP);
  });

  test("the one-click's folder holds an about.md and the two sheets, and never a key", () => {
    const made = appFolderFiles("data", "shopify", null, new Set(["data/shopify/about.md"]));
    expect(made.folder).toBe("data/shopify-2");
    expect(made.about?.text).toMatch(/^---\nsource: shopify\nname: "Shopify"\ndataset: orders\n---/);
    expect(made.about?.text).not.toMatch(/shpss_|shpat_|secret:|token:/);
    expect(made.sheet?.path).toBe("data/shopify-2/orders.csv");
    expect(made.moreSheets).toEqual([{ path: "data/shopify-2/traffic.csv", text: "" }]);
    expect("key" in made).toBe(false);
  });
});

describe("Shopify's Connect form", () => {
  const dialog = (extra: Record<string, unknown>) =>
    h(ConnectSourceDialog, { dataFolder: "data", taken: new Set<string>(), sheet: false, onMake: async () => null, onMakeUrl: async () => null, onConnectApp: async () => null, sources: [], onClose: () => {}, ...extra });

  test("with one-click, the form asks only for the store, and Connect with Shopify hands it on", async () => {
    const asked: string[] = [];
    const flow: ShopifyFlow = { begin: async (store) => (asked.push(store), null) };
    let closed = 0;
    await mount(dialog({ shopify: flow, onClose: () => (closed += 1) }));
    await press("connect-app-shopify");
    expect(find("connect-shopify-store")).not.toBeNull();
    expect(find("connect-app-client")).toBeNull();
    expect(find("connect-app-key")).toBeNull();
    type("connect-shopify-store", " your-store.myshopify.com ");
    await press("connect-shopify-make");
    expect(asked).toEqual(["your-store.myshopify.com"]);
    expect(closed).toBe(1);
  });

  test("an install approved on Shopify arrives with its store filled in", async () => {
    const asked: string[] = [];
    await mount(dialog({ shopify: { pendingStore: "your-store.myshopify.com", begin: async (store) => (asked.push(store), null) } satisfies ShopifyFlow }));
    await press("connect-app-shopify");
    expect(valueOf("connect-shopify-store")).toBe("your-store.myshopify.com");
    expect(document.body.textContent).toMatch(/Shopify already approved your-store\.myshopify\.com/);
    await press("connect-shopify-make");
    expect(asked).toEqual(["your-store.myshopify.com"]);
  });

  test("leaving for Shopify's page keeps the form busy and closes nothing", async () => {
    let closed = 0;
    await mount(dialog({ shopify: { begin: async () => ({ redirected: true as const }) } satisfies ShopifyFlow, onClose: () => (closed += 1) }));
    await press("connect-app-shopify");
    type("connect-shopify-store", "your-store");
    await press("connect-shopify-make");
    expect(document.body.textContent).toMatch(/Opening Shopify/);
    expect(closed).toBe(0);
  });

  test("the store's own app is one link away, with the store already typed", async () => {
    await mount(dialog({ shopify: { begin: async () => null } satisfies ShopifyFlow }));
    await press("connect-app-shopify");
    type("connect-shopify-store", "your-store");
    await press("connect-shopify-own-app");
    expect(find("connect-app-client")).not.toBeNull();
    expect(valueOf("connect-app-account")).toBe("your-store");
  });

  test("the fallback connects into the folder already made when this deployment has no Shopify app", async () => {
    const made: AppSourceFiles[] = [];
    await mount(dialog({ shopify: { begin: async () => ({ noApp: "data/shopify" }) } satisfies ShopifyFlow, onConnectApp: async (files: AppSourceFiles) => (made.push(files), null) }));
    await press("connect-app-shopify");
    type("connect-shopify-store", "your-store");
    await press("connect-shopify-make");
    expect(document.body.textContent).toMatch(/One-click isn't set up/);
    type("connect-app-client", "abc123");
    type("connect-app-key", "Zz9".repeat(14));
    await press("connect-app-make");
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ folder: "data/shopify", about: null, sheet: null, moreSheets: [], account: "your-store", client: "abc123" });
  });

  test("without one-click (a phone, or not an owner on the web), Shopify's form is the store's own app", async () => {
    await mount(dialog({}));
    await press("connect-app-shopify");
    expect(find("connect-shopify-store")).toBeNull();
    expect(find("connect-app-client")).not.toBeNull();
  });
});
