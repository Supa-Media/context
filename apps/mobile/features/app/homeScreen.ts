import { hashTitle } from "@context/shared/src/cardHash";
import type { ResolvedWebsitePage } from "@context/shared";

// The manifest installs Context at /console. With no manifest Safari saves
// the current address, including a note's query, fragment or clean URL.
export function installsConsole(route: string, address: string): boolean {
  // Expo can update the route before writing browser history. Neither
  // a page being left nor one being opened should inherit the manifest.
  const isRoot = (path: string) => path === "/" || path === "/console" || path === "/console/";
  return isRoot(route) && isRoot(address);
}

/** Back can finish after the router updates. A push writes in a microtask. */
export function watchConsoleManifest(win: Window, route: string) {
  let remove: (() => void) | undefined;
  const sync = () => {
    const { pathname, search, hash } = win.location;
    if (installsConsole(route, pathname + search + hash)) {
      remove ??= headLink(win.document, "manifest", "/manifest.webmanifest");
    } else {
      remove?.();
      remove = undefined;
    }
  };
  const timer = win.setTimeout(sync, 0);
  win.addEventListener("popstate", sync);
  win.addEventListener("hashchange", sync);
  return () => {
    win.clearTimeout(timer);
    win.removeEventListener("popstate", sync);
    win.removeEventListener("hashchange", sync);
    remove?.();
  };
}

/** Use the public card endpoint, which checks the published page and version. */
export function pageIcon(
  page: ResolvedWebsitePage | { kind: "off" },
  handle: string | undefined,
  customDomain: boolean,
): string | null {
  if (page.kind !== "page" || page.audience !== "public" || !page.previewImage) return null;
  if (!customDomain && !handle) return null;
  const base = customDomain ? "/og/page.png" : `/og/w/@${encodeURIComponent(handle!)}.png`;
  const version = hashTitle(`image\n${page.previewImage}`);
  return `${base}?path=${encodeURIComponent(page.routePath)}&v=${version}`;
}

export function headLink(doc: Document, rel: "manifest" | "apple-touch-icon", href: string) {
  const link = doc.createElement("link");
  link.rel = rel;
  link.href = href;
  doc.head.appendChild(link);
  return () => link.remove();
}
