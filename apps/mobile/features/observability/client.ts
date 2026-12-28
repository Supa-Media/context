import { Platform } from "react-native";
import { redactTelemetryText, redactTelemetryValue, telemetryRoute } from "./privacy";
import { ACTIVE_EVENT, BUTTON_EVENT, type UsageButton } from "@context/shared";
import {
  analyticsEnvironment,
  createAnalyticsClient,
  hasSentryNativeRuntime,
} from "./runtime";
import type { AnalyticsClient, TelemetryProperties } from "./types";
import { recordActivity } from "./activity";
import { loadPreferences, onPreferencesChange, preferences } from "./preferences";
import { addressRoute, processingWithName, timingName, timingRecord, traceContext } from "./timingRecord";
import { noteVital } from "./vitals";

export type { TelemetryProperties } from "./types";

interface ErrorContext {
  componentStack?: string | null;
  mechanism?: string;
}

type SentrySdk = typeof import("@sentry/react-native");

/**
 * How the SDK is fetched: a dynamic import, so a build without a DSN never
 * pays for it. An object rather than a bare call so a test can hand in a fake
 * SDK — Jest cannot run `import()` without flags this suite does not use.
 */
export const sentryLoader: { load: () => Promise<SentrySdk> } = {
  load: () => import("@sentry/react-native"),
};
let sentry: SentrySdk | null = null;
let posthog: AnalyticsClient | null = null;
let initPromise: Promise<void> | null = null;
let currentUserId: string | null = null;
/** Auth said nobody is signed in before the SDK was ready to hear it. */
let accountToForget = false;

const pendingErrors: Array<{ error: unknown; context?: ErrorContext }> = [];
const pendingWebErrors: Array<{ error: unknown; sentryEventId?: string }> = [];
type PendingAnalytics = { kind: "screen"; name: string } | { kind: "event"; name: string; properties?: TelemetryProperties };
const pendingAnalytics: PendingAnalytics[] = [];
let analyticsStarting: Promise<void> | null = null;
function queueAnalytics(item: PendingAnalytics): void {
  if (posthogKey === "") return;
  pendingAnalytics.push(item);
  if (pendingAnalytics.length > MAX_PENDING) pendingAnalytics.shift();
}
const MAX_PENDING = 20;

const sentryDsn = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim() ?? "";
const posthogKey = process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim() ?? "";
const posthogHost = process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com";
const webPostHogErrors = Platform.OS === "web" && process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED !== "false";

function sampleRate(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

/** The page an error happened on, as its route, and the browser. Not the query, the referring page or anything else. */
function cleanRequest(request: unknown): { url?: string; headers?: Record<string, string> } {
  const { url, headers } = (request ?? {}) as { url?: unknown; headers?: Record<string, unknown> };
  const route = addressRoute(url);
  const browser = headers?.["User-Agent"];
  return {
    ...(route === undefined ? {} : { url: route }),
    ...(typeof browser === "string" ? { headers: { "User-Agent": browser } } : {}),
  };
}

/** The addresses a breadcrumb carries (a request, or a move between pages), as routes. */
function cleanAddresses(data: unknown): unknown {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return data;
  const clean: Record<string, unknown> = { ...data };
  for (const key of ["url", "from", "to"]) {
    if (typeof clean[key] === "string") clean[key] = addressRoute(clean[key]) ?? "[redacted]";
  }
  return clean;
}

type Breadcrumb = { type?: string; category?: string; level?: string; timestamp?: number };

/** A press is kept as its kind and time. A console line is not kept. */
function cleanBreadcrumb<T extends Breadcrumb>(breadcrumb: T): T | null {
  const category = breadcrumb.category ?? "";
  if (category === "console") return null;
  if (category === "touch" || category.startsWith("ui.")) {
    const { type, level, timestamp } = breadcrumb;
    return { type, category, level, timestamp } as T;
  }
  return cleanSentryEvent(breadcrumb);
}

function cleanSentryEvent<T>(event: T): T {
  if (event === null || typeof event !== "object") return event;
  const source = event as T & {
    message?: string;
    data?: unknown;
    extra?: unknown;
    contexts?: unknown;
    request?: unknown;
    user?: { id?: string };
    transaction?: string;
    sdkProcessingMetadata?: unknown;
    breadcrumbs?: Breadcrumb[];
    exception?: { values?: Array<{ value?: string }> };
  };
  const clean = { ...source };

  if (typeof source.message === "string") clean.message = redactTelemetryText(source.message);
  if (source.data !== undefined) clean.data = cleanAddresses(redactTelemetryValue(source.data));
  if (source.extra !== undefined) clean.extra = redactTelemetryValue(source.extra);
  if (source.contexts !== undefined) {
    const { trace, ...contexts } = source.contexts as Record<string, unknown>;
    clean.contexts = {
      ...(redactTelemetryValue(contexts) as Record<string, unknown>),
      ...(trace === undefined ? {} : { trace: traceContext(trace) }),
    };
  }
  if (source.transaction !== undefined) clean.transaction = timingName(source.transaction, undefined);
  if (source.sdkProcessingMetadata !== undefined) {
    const sampling = (source.sdkProcessingMetadata as { dynamicSamplingContext?: { transaction?: unknown } }).dynamicSamplingContext;
    clean.sdkProcessingMetadata = processingWithName(source.sdkProcessingMetadata, timingName(sampling?.transaction, undefined));
  }
  if (source.request !== undefined) clean.request = cleanRequest(source.request);
  // The internal id is the entire identity contract. Drop any SDK-added fields.
  if (source.user !== undefined) clean.user = source.user.id ? { id: source.user.id } : undefined;
  if (source.breadcrumbs !== undefined) {
    clean.breadcrumbs = source.breadcrumbs.map(cleanBreadcrumb).filter((breadcrumb) => breadcrumb !== null);
  }
  if (source.exception?.values !== undefined) {
    clean.exception = {
      ...source.exception,
      values: source.exception.values.map((value) => ({
        ...value,
        value:
          typeof value.value === "string" ? redactTelemetryText(value.value) : value.value,
      })),
    };
  }
  return clean;
}

async function initSentry(): Promise<void> {
  if (sentryDsn === "" || !hasSentryNativeRuntime()) return;
  // Sentry starts even with crash reports switched off, so turning them back
  // on works without a restart; `beforeSend` drops every error while the
  // switch is off. Feedback reports do not come through here at all: they go
  // to the control plane (`features/feedback/transport.ts`).
  const prefs = await loadPreferences();
  const sdk = await sentryLoader.load();
  sdk.init({
    dsn: sentryDsn,
    enabled: true,
    environment: __DEV__ ? "development" : "production",
    sendDefaultPii: false,
    enableAutoSessionTracking: prefs.crashReports,
    tracesSampleRate: sampleRate(
      process.env.EXPO_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
      __DEV__ ? 1 : 0.1,
    ),
    beforeSend: (event) => (preferences().crashReports ? cleanSentryEvent(event) : null),
    // Timing records come through here, not `beforeSend`, under the same switch.
    beforeSendTransaction: (event) => (preferences().crashReports ? timingRecord(event) : null),
    beforeBreadcrumb: (breadcrumb) => cleanBreadcrumb(breadcrumb),
  });
  sentry = sdk;
  if (currentUserId !== null) sdk.setUser({ id: currentUserId });
  for (const item of pendingErrors.splice(0)) sendErrorToSentry(item.error, item.context);
}

/** Set by a page that must never be recorded (`stopRecordingForVisit`). */
let recordingStopped = false;

function initPostHog(): Promise<void> {
  if (analyticsStarting !== null) return analyticsStarting;
  analyticsStarting = startPostHog().finally(() => { analyticsStarting = null; });
  return analyticsStarting;
}

async function startPostHog(): Promise<void> {
  if (posthogKey === "" || posthog !== null) return;
  const prefs = await loadPreferences();
  if (!prefs.screenCounts && !(webPostHogErrors && prefs.crashReports)) { pendingAnalytics.length = 0; return; }
  const client = await createAnalyticsClient({
    apiKey: posthogKey,
    host: posthogHost,
    replaySampleRate: prefs.recordings && !recordingStopped
      ? sampleRate(process.env.EXPO_PUBLIC_POSTHOG_REPLAY_SAMPLE_RATE, __DEV__ ? 1 : 0.1)
      : 0,
  });
  await client.ready();
  if (accountToForget && currentUserId === null) client.forgetAccount();
  accountToForget = false;
  client.register({
    app_env: analyticsEnvironment(),
    app_product: typeof location !== "undefined" && /^(?:tex\.lc|tex-staging\.context\.lc)$/.test(location.hostname) ? "tex" : "context",
    app_platform: Platform.OS,
    app_analytics_version: 2,
    app_build: process.env.EXPO_PUBLIC_APP_BUILD ?? "unknown",
  });
  posthog = client;
  // A preference may have changed while the SDK was loading.
  if (!preferences().screenCounts) {
    pendingAnalytics.length = 0;
    client.setCapturing(false);
    client.stopRecording();
    if (webPostHogErrors) flushWebErrors();
    return;
  }
  if (webPostHogErrors) client.setCapturing(true);
  if (webPostHogErrors) flushWebErrors();
  if (currentUserId !== null) client.identify(currentUserId);
  if (!preferences().recordings || recordingStopped) client.stopRecording();
  for (const item of pendingAnalytics.splice(0)) {
    if (item.kind === "screen") client.screen(item.name);
    else client.capture(item.name, item.properties);
  }
}

/**
 * Settings → Feedback, applied without a restart where the vendor
 * allows it. Turning recordings back on waits for the next visit: starting a
 * recording mid-session would skip the sampling the rate exists to apply.
 */
onPreferencesChange((next) => {
  if (!next.crashReports) pendingErrors.length = 0;
  if (!next.screenCounts) {
    pendingAnalytics.length = 0;
    posthog?.setCapturing(false);
  }
  else if (posthog === null) void initPostHog().catch(() => {});
  else {
    posthog.setCapturing(true);
    if (currentUserId !== null) posthog.identify(currentUserId);
  }
  if (webPostHogErrors) {
    if (!next.crashReports) pendingWebErrors.length = 0;
    if (posthog === null && next.crashReports) void initPostHog().catch(() => {});
    else posthog?.setCapturing(next.screenCounts);
  }
  if (!next.recordings) posthog?.stopRecording();
});

/**
 * For a page that must never be recorded. It stays off until the next visit, like a recording switched off in Settings,
 * and also when the page opens before the SDK is ready. Events are still counted.
 */
export function stopRecordingForVisit(): void {
  recordingStopped = true;
  posthog?.stopRecording();
}

/** Idempotent and deliberately non-fatal: telemetry can never stop the app. */
export function initObservability(): Promise<void> {
  if (initPromise !== null) return initPromise;
  initPromise = Promise.allSettled([initSentry(), initPostHog()]).then((results) => {
    for (const result of results) {
      if (result.status === "rejected") {
        // This is the one failure that cannot reliably report itself remotely.
        console.warn("[observability] initialization failed", result.reason);
      }
    }
  });
  return initPromise;
}

function sendErrorToSentry(error: unknown, context?: ErrorContext): string | undefined {
  if (!preferences().crashReports) return undefined;
  if (sentry === null) {
    pendingErrors.push({ error, context });
    if (pendingErrors.length > MAX_PENDING) pendingErrors.shift();
    return undefined;
  }
  let eventId: string | undefined;
  sentry.withScope((scope) => {
    if (context?.mechanism) scope.setTag("context.mechanism", context.mechanism);
    if (context?.componentStack) {
      scope.setContext("react", { componentStack: redactTelemetryText(context.componentStack) });
    }
    if (posthog !== null) scope.setTag("posthog.session_id", posthog.getSessionId());
    eventId = sentry?.captureException(error);
  });
  return eventId;
}

function sendWebError(error: unknown, sentryEventId?: string): string | undefined {
  if (!preferences().crashReports) return undefined;
  if (posthog === null) {
    pendingWebErrors.push({ error, sentryEventId });
    if (pendingWebErrors.length > MAX_PENDING) pendingWebErrors.shift();
    return undefined;
  }
  try { return posthog.captureException?.(error, sentryEventId); } catch { return undefined; }
}

function flushWebErrors(): void {
  for (const item of pendingWebErrors.splice(0)) sendWebError(item.error, item.sentryEventId);
}

/**
 * Reports an error and answers the event id, so a feedback report
 * written about it can point at it. `undefined` while the reporter is starting.
 * While both run on the web the id is Sentry's, and PostHog's copy carries it,
 * so one reference finds the error in either; once Sentry is off it is PostHog's.
 */
export function reportError(error: unknown, context?: ErrorContext): string | undefined {
  const sentryEventId = sendErrorToSentry(error, context);
  const postHogEventId = webPostHogErrors ? sendWebError(error, sentryEventId) : undefined;
  const eventId = sentryEventId ?? postHogEventId;
  // This session is no longer a clean one (`./vitals`).
  noteVital("error");
  // The error's class name and a reference, never its message: a message can
  // quote whatever the failing code was holding.
  const name = error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : "Error";
  recordActivity("error", eventId === undefined ? name : `${name} · ref ${eventId.slice(0, 8)}`);
  return eventId;
}

export function trackEvent(name: string, properties?: TelemetryProperties): void {
  const cleanProperties =
    properties === undefined
      ? undefined
      : (redactTelemetryValue(properties) as TelemetryProperties);
  if (preferences().screenCounts) {
    if (posthog === null) queueAnalytics({ kind: "event", name, properties: cleanProperties });
    else { try { posthog.capture(name, cleanProperties); } catch { /* Analytics never changes the operation result. */ } }
  }
  try { sentry?.addBreadcrumb({ category: "product", message: name, data: cleanProperties }); } catch { /* Best effort. */ }
}

/**
 * A named button was pressed. The name is the whole event: never the button's
 * words, never what it acted on (`@context/shared`'s `USAGE_BUTTONS`).
 */
export function trackButton(button: UsageButton): void {
  trackEvent(BUTTON_EVENT, { button });
}

/**
 * Thirty seconds of somebody using the app (`./activeTime`). PostHog only: a
 * breadcrumb every thirty seconds would push out the ones a crash report needs.
 */
export function trackActive(): void {
  if (preferences().screenCounts) posthog?.capture(ACTIVE_EVENT);
}

export function trackScreen(pathname: string): void {
  const screen = telemetryRoute(pathname);
  recordActivity("screen", screen);
  if (!preferences().screenCounts) {
    // Counted nowhere; the breadcrumb below still helps a crash report.
  } else if (posthog === null) {
    const last = pendingAnalytics.at(-1);
    if (last?.kind !== "screen" || last.name !== screen) queueAnalytics({ kind: "screen", name: screen });
  } else {
    posthog.screen(screen);
  }
  sentry?.addBreadcrumb({ category: "navigation", message: screen });
}

/** Stable database id only. Never send email, note path, context slug or name. */
export function setObservabilityUser(userId: string): void {
  if (currentUserId === userId) return;
  currentUserId = userId;
  sentry?.setUser({ id: userId });
  if (preferences().screenCounts) posthog?.identify(userId);
  for (const listener of userListeners) listener();
}

export function resetObservabilityUser(): void {
  const changed = currentUserId !== null;
  currentUserId = null;
  pendingAnalytics.length = 0;
  sentry?.setUser(null);
  posthog?.reset();
  if (changed) for (const listener of userListeners) listener();
}

/**
 * Auth resolved and nobody is signed in. Somebody who was is signed out as `resetObservabilityUser` does it. A visitor
 * who never was keeps their id and what the page has queued: this is every signed-out page load, and dropping the queue
 * here lost each one's first screen and source, since auth answers before the SDK is ready.
 */
export function noteNobodySignedIn(): void {
  if (currentUserId !== null) resetObservabilityUser();
  else if (posthog === null) accountToForget = true;
  else posthog.forgetAccount();
}

const userListeners = new Set<() => void>();

/** Who is signed in, as telemetry knows it: the account id, or null. */
export function observedUserId(): string | null {
  return currentUserId;
}

export function onObservedUserChange(listener: () => void): () => void {
  userListeners.add(listener);
  return () => userListeners.delete(listener);
}

/**
 * Whether somebody is signed in, as far as telemetry knows — the root layout
 * sets the user on sign-in and resets it on sign-out. The broken page sits
 * outside the signed-in layout and reads this to offer a report only to
 * someone we can answer.
 */
export function hasObservedUser(): boolean {
  return currentUserId !== null;
}
