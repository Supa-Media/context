import { hashTitle } from "@context/shared/src/cardHash";
import type { ResolvedWebsitePage } from "@context/shared";

// The manifest installs Context at /console. With no manifest Safari saves
// the current address, including a note's query, fragment or clean URL.
export function installsConsole(path: string): boolean {
  return path === "/" || path === "/console" || path === "/console/";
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
