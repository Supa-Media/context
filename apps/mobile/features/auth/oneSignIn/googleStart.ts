/**
 * Starting a Google sign-in from the browser (step 3 contract): a random 32-byte key stays in this tab's
 * sessionStorage, only its SHA-256 goes to the server, and the window navigates (never fetches) to the Convex
 * site's `/auth/google/start`, which sets the `__Host-` cookie the callback needs.
 */
export const GOOGLE_KEY_STORAGE = "context.googleSignIn.key";

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function keyHashOf(key: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));
}

/**
 * The Convex site origin (HTTP actions). `EXPO_PUBLIC_CONVEX_SITE_URL` when a deployment sets one; otherwise the
 * deployment URL with Convex's own `.convex.cloud` → `.convex.site` swap. Null when neither is known.
 */
export function convexSiteUrl(
  site: string | undefined = process.env.EXPO_PUBLIC_CONVEX_SITE_URL,
  cloud: string | undefined = process.env.EXPO_PUBLIC_CONVEX_URL,
): string | null {
  if (site !== undefined && site.trim() !== "") return site.trim().replace(/\/+$/, "");
  if (cloud === undefined || !/\.convex\.cloud\/?$/.test(cloud.trim())) return null;
  return cloud.trim().replace(/\/+$/, "").replace(/\.convex\.cloud$/, ".convex.site");
}

export function googleStartUrl(site: string, keyHash: string, next: string, tex: boolean): string {
  const query = new URLSearchParams({ key_hash: keyHash, next, from: tex ? "tex" : "" });
  return `${site}/auth/google/start?${query.toString()}`;
}

/** The key this tab started with, or null (another tab, a cleared session, or not the web). */
export function storedGoogleKey(): string | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(GOOGLE_KEY_STORAGE);
  } catch {
    return null;
  }
}

/** Make and keep the key, then leave for Google. False when this cannot run here (no site URL, no storage). */
export async function startGoogleSignIn(next: string, tex: boolean): Promise<boolean> {
  const site = convexSiteUrl();
  if (site === null || typeof window === "undefined" || typeof sessionStorage === "undefined") return false;
  const key = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(GOOGLE_KEY_STORAGE, key);
  window.location.assign(googleStartUrl(site, await keyHashOf(key), next, tex));
  return true;
}
