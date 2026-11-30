/**
 * A navigation that landed on Chrome's own error page is not a loaded site.
 *
 * `chromewebdata` and `chrome-error:` are what Chrome shows for `net::ERR_*`.
 * A document HTTP status on the real host, including a 403, is the site's
 * answer and is not one of these.
 */

const NET = /net::ERR_[A-Z0-9_]{1,60}/;

/** Why this address is a failed navigation, or null when it is a real page. `netError` is Chrome's `net::ERR_*` text. */
export function pageLoadFailure(href: unknown, netError = ""): string | null {
  const url = typeof href === "string" ? href : "";
  const net = NET.exec(netError)?.[0] ?? "";
  if (url.startsWith("chrome-error:") || url.startsWith("chrome://")) return net || "chrome error page";
  try {
    if (new URL(url).hostname === "chromewebdata") return net || "chrome error page";
  } catch {
    // Not a URL. An unset href is not by itself a Chrome error page.
  }
  return null;
}

/** The words a failed goto may show. A net error is kept; anything else stays the generic line. */
export function gotoFailureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const net = NET.exec(message)?.[0];
  if (net) return net;
  if (message === "chrome error page" || message.startsWith("chrome error page")) return message.slice(0, 180);
  return "that did not work on this page";
}

const PROXY_CONNECT = /net::ERR_(?:SOCKS|PROXY|TUNNEL)_/;

/** A residential proxy that never connected. A reset or a refused name is not one of these. */
export function proxyConnectFailure(reason: unknown): boolean {
  return typeof reason === "string" && PROXY_CONNECT.test(reason);
}

/**
 * Chrome reports `net::ERR_ABORTED` for a redirect it then follows. The main
 * frame has landed when its address is a real http(s) host and the document
 * status is 2xx or 3xx. An error page, or an abort with no such status, is
 * still a failure.
 */
function landedAfterRedirect(href: unknown, status: unknown): boolean {
  const code = typeof status === "number" && Number.isInteger(status) ? status : NaN;
  if (code < 200 || code >= 400) return false;
  if (typeof href !== "string" || /^(about|chrome-error|chrome|blob|data):/.test(href)) return false;
  try {
    const url = new URL(href);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0 && url.hostname !== "chromewebdata";
  } catch {
    return false;
  }
}

/**
 * Why this navigation failed, or null when the page is usable. `status` is
 * the main frame's document status. `net::ERR_ABORTED` alone is not a failure
 * after a redirect onto a real host.
 */
export function navigationFailure(href: unknown, netError: unknown, status: unknown): string | null {
  const text = typeof netError === "string" ? netError : "";
  const net = NET.exec(text)?.[0] ?? "";
  if (net === "net::ERR_ABORTED" && landedAfterRedirect(href, status)) return null;
  const page = pageLoadFailure(href, text);
  if (page) return page;
  if (net) return net;
  return null;
}

/**
 * An open or a back that threw has still landed when the page is now a real
 * http(s) site, not Chrome's error page or a blank one, the throw named no
 * net::ERR_*, and it is where it went: `asked` (a goto's address), or anywhere
 * but `before`, the page it started on. Off-limits pages are turned away
 * before this is asked.
 */
export function landedAfterStumble(asked: string | null, before: string | null, landed: string | null, reason: string | undefined): boolean {
  // A net::ERR_* is Chrome saying the page did not load, wherever the address points.
  if (landed === null || navigationFailure(landed, reason ?? "", null) !== null) return false;
  try {
    const url = new URL(landed);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname.length === 0) return false;
  } catch {
    return false;
  }
  return landed === asked || landed !== before;
}
