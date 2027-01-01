export const APP_LINKS_PATH = "/.well-known/apple-app-site-association";

const APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

// Apple takes the first match. Require at least one character so a missing
// query item doesn't exclude every page. The app also strips action keys.
const components = [
  ...["quickAction", "activityAction", "controlToken"].map((name) => ({
    "/": "/*",
    "?": { [name]: "?*" },
    exclude: true,
  })),
  ...["/console", "/console/*", "/meetings", "/meetings/*", "/alert/*"].map((path) => ({ "/": path })),
];

export function appLinksResponse(method: string, appId?: string): Response {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (!appId || !APP_ID.test(appId)) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const details = [{ appIDs: [appId], components }];
  return new Response(method === "HEAD" ? null : JSON.stringify({ applinks: { details } }), {
    headers: { "Content-Type": "application/json" },
  });
}
