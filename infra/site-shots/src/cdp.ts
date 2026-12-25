/**
 * Just enough of the Chrome DevTools Protocol to drive a page we did not
 * launch: Browserbase's (./browserbase.ts). `@cloudflare/puppeteer` only
 * connects to Cloudflare's own browsers, so this speaks CDP over a Worker
 * WebSocket and presents the same `BrowsePage` that ./browse.ts drives, which
 * keeps every rule there (the host check before typing, readings without
 * field values) the same whichever browser is behind it.
 */

import type { BrowsePage } from "./browse";
import { frameLister } from "./cdpFrames";
import { turnOffPasskeys } from "./passkeys";
import { type Solver, watchSolver } from "./captchaSolver";
import { setFileInput } from "./upload";
import { navigationFailure, pageRequests } from "./pageLoad";

/** One CDP connection: send a method, get its result. */
export interface CdpTransport {
  send<T = unknown>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T>;
  /** Hear an event the browser sends unasked (a download beginning), by its method name. */
  on?(method: string, listener: (params: unknown, sessionId?: string) => void): void;
  close(): void;
}

const CALL_TIMEOUT_MS = 12_000;

/** Open a CDP WebSocket from a Worker. `wss:` is fetched as `https:` with an Upgrade. */
export async function connectCdp(wsUrl: string, fetcher: typeof fetch = fetch): Promise<CdpTransport> {
  const response = await fetcher(wsUrl.replace(/^wss:/, "https:"), { headers: { Upgrade: "websocket" } });
  const socket = (response as Response & { webSocket?: WebSocket | null }).webSocket;
  if (!socket) throw new Error("the browser would not connect");
  socket.accept();
  let next = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, Array<(params: unknown, sessionId?: string) => void>>();
  socket.addEventListener("message", (event) => {
    let message: { id?: number; method?: string; params?: unknown; sessionId?: string; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data as ArrayBuffer));
    } catch {
      return;
    }
    if (typeof message.id !== "number") {
      if (typeof message.method === "string") for (const listener of listeners.get(message.method) ?? []) listener(message.params, message.sessionId);
      return;
    }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    // The protocol's own error text can quote the page; it stays here.
    if (message.error) waiting.reject(new Error("cdp error"));
    else waiting.resolve(message.result);
  });
  socket.addEventListener("close", () => {
    for (const waiting of pending.values()) waiting.reject(new Error("closed"));
    pending.clear();
  });
  return {
    send<T>(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
      const id = next++;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("timed out"));
        }, CALL_TIMEOUT_MS);
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v as T);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    on(method, listener) {
      listeners.set(method, [...(listeners.get(method) ?? []), listener]);
    },
    close() {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    },
  };
}

const KEY_CODES: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Space: 32 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One attached page: raw CDP calls on it, an evaluate, and a wait for it to load. */
export interface AttachedPage {
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  evaluate<T>(source: string): Promise<T>;
  settle(timeout: number): Promise<void>;
  /** Browserbase's captcha solver, heard on this connection (./captchaSolver.ts). */
  solver?: Solver;
}

/**
 * Attach to the browser's first page, the one `/browse` drives, so the
 * person's view (`./view.ts`) and the assistant's steps are on the same page,
 * with passkeys off on it for as long as this connection lasts.
 */
export async function attachPage(cdp: CdpTransport): Promise<AttachedPage> {
  const { targetInfos } = await cdp.send<{ targetInfos: Array<{ targetId: string; type: string }> }>("Target.getTargets");
  let targetId = targetInfos.find((t) => t.type === "page")?.targetId;
  if (!targetId) targetId = (await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" })).targetId;
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  const send = <T>(method: string, params?: Record<string, unknown>) => cdp.send<T>(method, params, sessionId);

  async function evaluate<T>(source: string): Promise<T> {
    const result = await send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>("Runtime.evaluate", {
      expression: source,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error("the page threw");
    return result.result?.value as T;
  }

  async function settle(timeout: number): Promise<void> {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const state = await evaluate<string>("document.readyState").catch(() => "loading");
      if (state === "complete") break;
      await sleep(200);
    }
    await sleep(300);
  }

  // Heard from here on: a press made while Browserbase solves a captcha is turned away (./captchaSolver.ts).
  const solver = await watchSolver(cdp, (method) => send(method));
  const attached = { send, evaluate, settle, solver };
  // Before anything presses or pictures the page: a passkey window Chrome
  // draws over it is in no picture and takes every press (./passkeys.ts).
  await turnOffPasskeys(attached);
  return attached;
}

/** Attach to the browser's first page (or use `attached`) and drive it as a `BrowsePage`. */
export async function cdpPage(cdp: CdpTransport, attached?: AttachedPage): Promise<BrowsePage> {
  const { send, evaluate, settle, solver } = attached ?? (await attachPage(cdp));
  const mouseClick = async (x: number, y: number) => {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  };

  async function focus(selector: string): Promise<void> {
    const found = await evaluate<boolean>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.scrollIntoView({ block: "center" });
      el.focus();
      return true;
    })()`);
    if (!found) throw new Error("no such element");
  }

  const page: BrowsePage = {
    async goto(url, { timeout }) {
      // Heard before the navigation, so a proxy failure is not thrown away.
      // A redirect's document is aborted (`net::ERR_ABORTED`) and then the
      // main frame lands; that status is the one that counts.
      // Only the page's own request can fail it: a blocked image or tracker
      // says nothing about the page around it (`pageRequests`).
      const requests = pageRequests();
      let documentStatus = 0;
      let mainFrame = "";
      const onResponse = (params: unknown) => {
        const message = params as { type?: unknown; frameId?: unknown; response?: { status?: unknown } };
        if (message.type !== "Document" || typeof message.response?.status !== "number") return;
        if (mainFrame && message.frameId !== mainFrame) return;
        documentStatus = message.response.status;
      };
      cdp.on?.("Network.requestWillBeSent", requests.onSent);
      cdp.on?.("Network.loadingFailed", requests.onFailed);
      cdp.on?.("Network.responseReceived", onResponse);
      try {
        await send("Page.enable").catch(() => undefined);
        await send("Network.enable").catch(() => undefined);
        const tree = await send<{ frameTree?: { frame?: { id?: unknown } } }>("Page.getFrameTree").catch(() => null);
        if (typeof tree?.frameTree?.frame?.id === "string") mainFrame = tree.frameTree.frame.id;
        requests.inFrame(mainFrame);
        const navigated = await send<{ errorText?: string; loaderId?: unknown }>("Page.navigate", { url });
        const navigateError = typeof navigated?.errorText === "string" ? navigated.errorText.slice(0, 200) : "";
        requests.navigated(navigated?.loaderId, navigateError);
        if (navigateError && !navigateError.includes("net::ERR_ABORTED")) throw new Error(navigateError);
        // The load event, or the ready-state poll, whichever finishes first.
        // The timer is cleared either way: a race left running would hold the
        // request open for the whole goto budget. An error page is readyState
        // complete, so the address is checked after.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, timeout);
          const finish = () => {
            clearTimeout(timer);
            resolve();
          };
          cdp.on?.("Page.loadEventFired", finish);
          settle(timeout).then(finish, finish);
        });
        const href = await evaluate<string>("location.href").catch(() => "");
        const reported = await evaluate<unknown>("(performance.getEntriesByType('navigation').at(-1) || {}).responseStatus").catch(() => 0);
        const status = typeof reported === "number" && reported >= 200 ? reported : documentStatus;
        const failure = navigationFailure(href, navigateError || requests.error(), status);
        if (failure) throw new Error(failure);
      } finally {
        // No address, only what kind of request it was and whether it was the page itself.
        for (const blocked of requests.finish()) console.log(JSON.stringify({ event: "site_shots_request_blocked", ...blocked }));
      }
    },
    evaluate,
    async click(selector) {
      const box = await evaluate<{ x: number; y: number } | null>(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (!box) throw new Error("no such element");
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
      }
    },
    async type(selector, text) {
      await focus(selector);
      await send("Input.insertText", { text });
    },
    async select() {
      throw new Error("select runs in the page");
    },
    async goBack({ timeout }) {
      await evaluate("history.back()");
      await settle(timeout);
    },
    keyboard: {
      async press(key) {
        const code = KEY_CODES[key];
        if (code === undefined) throw new Error("no such key");
        const text = key === "Enter" ? "\r" : key === "Space" ? " " : undefined;
        // A key's name as the page reads it in `event.key`: Space is a blank, every other is its own name.
        const named = key === "Space" ? " " : key;
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: named, code: key, windowsVirtualKeyCode: code, ...(text ? { text } : {}) });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: named, code: key, windowsVirtualKeyCode: code });
      },
    },
    mouse: {
      click: mouseClick,
      // A wheel turns whatever is under the point, an embedded frame's list included.
      async wheel(x, y, deltaY) {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY });
      },
    },
    frames: frameLister(cdp, send, mouseClick),
    setFiles: (selector, paths) => setFileInput(send, selector, paths, null),
    async screenshot({ quality }) {
      const shot = await send<{ data?: unknown }>("Page.captureScreenshot", { format: "jpeg", quality });
      if (typeof shot?.data !== "string") throw new Error("no picture");
      return shot.data;
    },
    async waitForNetworkIdle({ timeout }) {
      await settle(timeout);
    },
    solving: () => solver?.state() === "solving",
  };
  return page;
}
