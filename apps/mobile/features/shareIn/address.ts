import { CONSOLE_ROUTE } from "../auth/redirect";

type Destination = { kind: "shared"; url: string } | { kind: "page"; path: string };

export function shareKeyOf(url: string): string | null {
  return /^context:\/\/dataUrl=([A-Za-z0-9]+)#(?:media|file|weburl|text)$/.exec(url)?.[1] ?? null;
}

export function openedWith(given: string, home = CONSOLE_ROUTE): Destination {
  if (shareKeyOf(given) !== null) return { kind: "shared", url: given };
  if (/^context:\/*dataUrl=/i.test(given)) return { kind: "page", path: home };
  if (!/^https?:/i.test(given.trimStart())) return { kind: "page", path: given };

  try {
    const url = new URL(given);
    if (
      (url.origin !== "https://context.lc" && url.origin !== "https://www.context.lc") ||
      !/^\/(console|meetings|alert)(\/|$)/.test(url.pathname)
    ) return { kind: "page", path: home };

    // A web link names a page. Only the app's own shortcuts can operate it.
    // Read decoded names and collect separately so adjacent repeats cannot be skipped.
    const kept = new URLSearchParams();
    for (const [name, value] of url.searchParams) {
      if (!/^(quickAction|activityAction|controlToken)/i.test(name)) kept.append(name, value);
    }
    const query = kept.toString();
    return { kind: "page", path: url.pathname + (query ? "?" + query : "") + url.hash };
  } catch {
    return { kind: "page", path: home };
  }
}
