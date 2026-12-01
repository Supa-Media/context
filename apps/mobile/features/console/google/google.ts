export const GOOGLE_CALLBACK_PATH = "/connect/google";

/**
 * The web origins that finish Google connect: production, local development, and the origin this
 * build was made for (`EXPO_PUBLIC_SITE_ORIGIN`, e.g. staging's), so a deployment answers on its own
 * address without a host written here. Convex still checks the redirect against its own APP_ORIGIN,
 * and Google against the callback registered on that deployment's OAuth client.
 */
export function googleRedirectOrigins(configured: string | undefined = process.env.EXPO_PUBLIC_SITE_ORIGIN): readonly string[] {
  const origins = ["https://context.lc", "http://localhost:4601"];
  const own = httpsOrigin(configured);
  if (own !== null && !origins.includes(own)) origins.push(own);
  return Object.freeze(origins);
}

/** `value` when it is exactly an https origin (no path, query or credentials), otherwise null. */
function httpsOrigin(value: string | undefined): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.origin !== value) return null;
  return parsed.origin;
}

export const GOOGLE_REDIRECT_ORIGINS: readonly string[] = googleRedirectOrigins();

/**
 * A pull request preview's web app (`context-router-pr<N>.<account>.workers.dev`). Its Google is the
 * preview's own emulators Worker (packages/emulators), which accepts any redirect address, so connect
 * works there too; Convex still allows only its own APP_ORIGIN.
 */
const PREVIEW_ROUTER = /^https:\/\/context-router-pr([1-9][0-9]{0,6})\.([a-z0-9-]+)\.workers\.dev$/;

const GOOGLE_COMPLETION_PREFIX = "context.googleConnect.";

export function browserOrigin(): string | null {
  const location = (globalThis as { location?: { origin?: unknown } }).location;
  const origin = location?.origin;
  return typeof origin === "string" && origin.length > 0 ? origin : null;
}

export function googleRedirectUri(
  origin: string | null | undefined,
  allowed: readonly string[] = GOOGLE_REDIRECT_ORIGINS,
): string | null {
  if (typeof origin !== "string") return null;
  if (!allowed.includes(origin) && !PREVIEW_ROUTER.test(origin)) return null;
  return `${origin}${GOOGLE_CALLBACK_PATH}`;
}

export function isGoogleAuthorizeUrl(url: string, origin: string | null = browserOrigin()): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.hostname === "accounts.google.com") return true;
  // On a preview only: that same preview's emulators, never another preview's or any other host.
  const preview = origin === null ? null : PREVIEW_ROUTER.exec(origin);
  return (
    preview !== null &&
    parsed.hostname === `context-emulators-pr${preview[1]}.${preview[2]}.workers.dev` &&
    parsed.port === "" &&
    parsed.pathname.startsWith("/google/o/oauth2/")
  );
}

export function stateFromGoogleAuthorizeUrl(url: string): string | null {
  if (!isGoogleAuthorizeUrl(url)) return null;
  return new URL(url).searchParams.get("state");
}

function storage(): Storage | null {
  try {
    const globalStore = (globalThis as { sessionStorage?: Storage }).sessionStorage;
    if (globalStore) return globalStore;
    const browserWindow = (globalThis as { window?: { sessionStorage?: Storage } }).window;
    return browserWindow?.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function rememberGoogleCompletionSecret(state: string, secret: string): boolean {
  const store = storage();
  if (store === null || state.length === 0 || secret.length === 0) return false;
  try {
    store.setItem(`${GOOGLE_COMPLETION_PREFIX}${state}`, secret);
    return true;
  } catch {
    return false;
  }
}

/*
  The completion secret binds the flow to the browser tab that started it (RFC
  6749 §10.12); leaveForGoogle.web.ts leaves in the same tab, so session
  storage survives the round trip. The callback reads it with `peek` and
  forgets it only once the completion call has settled, so a remount of the
  callback screen while the call is in flight cannot lose it (the old
  read-and-delete turned such a remount into "Google did not connect").
*/
export function peekGoogleCompletionSecret(state: string): string | null {
  const store = storage();
  if (store === null || state.length === 0) return null;
  try {
    return store.getItem(`${GOOGLE_COMPLETION_PREFIX}${state}`);
  } catch {
    return null;
  }
}

export function forgetGoogleCompletionSecret(state: string): void {
  const store = storage();
  if (store === null || state.length === 0) return;
  try {
    store.removeItem(`${GOOGLE_COMPLETION_PREFIX}${state}`);
  } catch {
    // Nothing kept to forget.
  }
}

export type GoogleSyncServices = {
  gmail: boolean;
  calendar: boolean;
  chat: boolean;
};

export type GoogleStartState =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "failed"; headline: string; message?: string };

export type GoogleCallback =
  | { kind: "ready"; code: string; state: string }
  | { kind: "cancelled" }
  | { kind: "incomplete" };

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

export function parseGoogleCallback(params: {
  code?: string | string[];
  state?: string | string[];
  error?: string | string[];
}): GoogleCallback {
  if (firstParam(params.error) !== null) return { kind: "cancelled" };
  const code = firstParam(params.code);
  const state = firstParam(params.state);
  if (code === null || state === null) return { kind: "incomplete" };
  return { kind: "ready", code, state };
}

export function googleE2ECompletionSecret(params: {
  completionSecret?: string | string[];
}): string | null {
  if (process.env.EXPO_PUBLIC_E2E_FIXTURE !== "1") return null;
  return firstParam(params.completionSecret);
}

function errorCodeOf(error: unknown): string | undefined {
  const data = (error as { data?: unknown } | null)?.data;
  if (typeof data !== "object" || data === null || !("code" in data)) return undefined;
  const code = (data as { code: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function errorMessageOf(error: unknown): string | undefined {
  const data = (error as { data?: unknown } | null)?.data;
  if (typeof data !== "object" || data === null || !("message" in data)) return undefined;
  const message = (data as { message: unknown }).message;
  return typeof message === "string" && message.length > 0 ? message : undefined;
}

export function describeGoogleStartFailure(error: unknown): Extract<GoogleStartState, { kind: "failed" }> {
  switch (errorCodeOf(error)) {
    case "GOOGLE_PRODUCTS_REQUIRED":
      return {
        kind: "failed",
        headline: "Choose something to sync",
        message: "Pick Gmail, Calendar, Chat, or any combination of them.",
      };
    case "MAIL_CONNECT_DISABLED":
      return {
        kind: "failed",
        headline: "Google mail and chat are not enabled here",
        message: errorMessageOf(error) ?? "This deployment has not enabled Gmail or Chat connect yet.",
      };
    case "CALENDAR_CONNECT_DISABLED":
      return {
        kind: "failed",
        headline: "Google Calendar is not enabled here",
        message: errorMessageOf(error) ?? "This deployment has not enabled Calendar connect yet.",
      };
    case "MAIL_CONNECT_NOT_CONFIGURED":
      return {
        kind: "failed",
        headline: "Google OAuth is not set up here",
        message: errorMessageOf(error) ?? "This deployment is missing its Google OAuth client.",
      };
    case "REDIRECT_URI_NOT_ALLOWED":
      return {
        kind: "failed",
        headline: "This address cannot finish Google connect",
        message: "Open Context at its own web address and try again.",
      };
    case "NOT_PERSONAL_OWNER":
    case "NOT_OWNER":
      return {
        kind: "failed",
        headline: "Only an owner can connect Google",
        message: "Ask an owner of this context to connect the Google account.",
      };
    default:
      return {
        kind: "failed",
        headline: "Could not start Google",
        message: "Google did not start the connection. Try again.",
      };
  }
}
