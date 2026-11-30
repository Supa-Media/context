/**
 * `/lab` (and `/admin/lab`, where it first opened): the Tex Lab left the app for Tex's own Worker, which serves it at
 * tex.lc/lab (decided by Dev, 2026-11-29). An address typed or saved on context.lc or staging still lands there. tex.lc
 * itself is Tex's Worker's, so it never reaches this one. A 302 with no edge caching, so the Lab can move again without a stale one.
 */
export const LAB_URL = "https://tex.lc/lab";

export function isLabPath(pathname: string): boolean {
  return pathname === "/lab" || pathname.startsWith("/lab/") || pathname === "/admin/lab";
}

export function labRedirectResponse(url: URL): Response | null {
  if (!isLabPath(url.pathname)) return null;
  return new Response(null, { status: 302, headers: { Location: LAB_URL, "Cache-Control": "no-store" } });
}
