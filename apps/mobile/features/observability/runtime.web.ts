import { BOT_EVENT } from "@context/shared";
import type { CaptureResult, CapturedNetworkRequest, PostHog } from "posthog-js";
import { redactTelemetryValue, telemetryRoute } from "./privacy";
import type { AnalyticsClient } from "./types";
import { onPreferencesChange, preferences } from "./preferences";
import type { TelemetryPreferences } from "./preferences";
import { maskReplayAttribute } from "./replayAttributes";

/** Sentry stays on web beside PostHog until the side-by-side run ends and `EXPO_PUBLIC_SENTRY_WEB` is `off`. */
export function hasSentryNativeRuntime(): boolean {
  return process.env.EXPO_PUBLIC_SENTRY_WEB !== "off";
}

/** React Native replay is native-only; PostHog analytics still work on web. */
export function hasPostHogReplayRuntime(): boolean {
  return false;
}

/** Keep each captured event tied to the consent under which it was created. */
export function createQueuedEventGuard() {
  let errors = 0;
  let usage = 0;
  let recordings = 0;
  const captured = new WeakMap<object, { category: "error" | "usage" | "recording"; generation: number }>();
  return {
    remember(event: CaptureResult) {
      const category = event.event === "$exception" ? "error" : event.event === "$snapshot" ? "recording" : "usage";
      captured.set(event, { category, generation: category === "error" ? errors : category === "recording" ? recordings : usage });
    },
    changed(next: TelemetryPreferences) {
      if (!next.crashReports) errors++;
      if (!next.screenCounts) usage++;
      if (!next.recordings || !next.screenCounts) recordings++;
    },
    filter(events: unknown[]) {
      return events.filter((event) => {
        if (!event || typeof event !== "object") return false;
        const entry = captured.get(event);
        return entry !== undefined && (entry.category === "error"
          ? entry.generation === errors && preferences().crashReports
          : entry.category === "recording"
            ? entry.generation === recordings && preferences().screenCounts && preferences().recordings
            : entry.generation === usage && preferences().screenCounts);
      });
    },
  };
}
type QueuedEventGuard = ReturnType<typeof createQueuedEventGuard>;

/**
 * The app's own hosts, where the router forwards `/ingest` to PostHog
 * (`infra/router/src/analyticsIngest.ts`). Exact names, like the router's.
 */
const FIRST_PARTY_HOSTS: ReadonlySet<string> = new Set([
  "context.lc",
  "tex.lc",
  "staging.context.lc",
  "tex-staging.context.lc",
]);

/** The hosts whose traffic is production, as the Usage tab counts it. */
const PRODUCTION_HOSTS: ReadonlySet<string> = new Set(["context.lc", "tex.lc"]);

/**
 * Where events are sent: the page's own origin under `/ingest` on our hosts,
 * so a blocker that drops requests to PostHog's address does not drop them,
 * and the configured host anywhere else (a local build, a self-hosted one).
 */
export function ingestHost(configured: string, pageOrigin?: string): string {
  if (pageOrigin === undefined) return configured;
  try {
    const url = new URL(pageOrigin);
    return url.protocol === "https:" && FIRST_PARTY_HOSTS.has(url.hostname) ? `${url.origin}/ingest` : configured;
  } catch {
    return configured;
  }
}

/** PostHog's own app, for links its SDK draws: `us.i.posthog.com` is `us.posthog.com`. */
function uiHost(configured: string): string | undefined {
  const match = /^https:\/\/(us|eu)\.i\.posthog\.com\/?$/.exec(configured);
  return match ? `https://${match[1]}.posthog.com` : undefined;
}

/**
 * `production`, `staging` or `development`, sent with every event so the one
 * PostHog project the three share can be told apart. On the web the hostname
 * decides, which is the one thing a staging build cannot claim by accident.
 */
export function analyticsEnvironment(hostname?: string): string {
  const host = hostname ?? (typeof location === "undefined" ? "" : location.hostname);
  if (PRODUCTION_HOSTS.has(host)) return "production";
  return FIRST_PARTY_HOSTS.has(host) ? "staging" : "development";
}

function sanitizedCurrentUrl(defaultUrl: string): string {
  try {
    const url = new URL(defaultUrl);
    return `${url.origin}${telemetryRoute(url.pathname)}`;
  } catch {
    return telemetryRoute(defaultUrl.split(/[?#]/, 1)[0] ?? "/");
  }
}

const AUTOCAPTURE_PROPERTIES = new Set([
  "distinct_id", "$device_id", "$user_id", "$session_id", "$window_id", "$is_identified",
  "$current_url", "$pathname", "$host", "$referrer", "$screen_name", "$event_type", "$ce_version",
  "$lib", "$lib_version", "$browser", "$browser_version", "$os", "$os_version", "$device_type",
  "$screen_height", "$screen_width", "$viewport_height", "$viewport_width",
  "app_env", "app_product", "app_platform", "app_build",
]);

/** Campaign tags, click ids and search words, which the SDK copies out of the address and the referrer. */
const CAMPAIGN_PROPERTY =
  /^(?:\$session_entry_|\$initial_)?(?:utm_\w+|gad_source|mc_cid|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|twclid|li_fat_id|igshid|ttclid|rdt_cid|epik|qclid|sccid|irclid|_kx|ph_keyword)$/;

/** SDK person properties can nest the initial URL under $set_once. */
function cleanVendorProperties(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanVendorProperties);
  if (value === null || typeof value !== "object") return value;
  const clean: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (/^\$(?:title|initial_title|el_text|elements|elements_chain|external_click_url)$/.test(key) || CAMPAIGN_PROPERTY.test(key)) continue;
    if (/^\$(?:.*_)?(?:url|referrer|pathname)$/.test(key) && typeof item === "string") {
      if (key.endsWith("referrer")) {
        try { clean[key] = new URL(item).origin; } catch { /* No opaque referrer. */ }
      } else clean[key] = sanitizedCurrentUrl(item);
    } else clean[key] = cleanVendorProperties(item);
  }
  return clean;
}

const EXCEPTION_CONTEXT: ReadonlyArray<readonly [string, RegExp]> = [
  ["app_env", /^(?:production|staging|development)$/],
  ["app_product", /^(?:context|tex)$/],
  ["app_build", /^[a-f0-9]{7,40}$/],
  ["sentry_event_id", /^[a-f0-9]{32}$/],
];

/** Exception messages, function names and context may contain arbitrary note text. */
function cleanExceptionProperties(properties: Record<string, unknown>, projectKey: string): Record<string, unknown> {
  const types = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError"]);
  const list = Array.isArray(properties.$exception_list) ? properties.$exception_list.slice(0, 10) : [];
  const exceptions = list.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const stack = source.stacktrace && typeof source.stacktrace === "object" ? source.stacktrace as Record<string, unknown> : {};
    const frames = Array.isArray(stack.frames) ? stack.frames.slice(0, 100).flatMap((item: unknown) => {
      if (!item || typeof item !== "object") return [];
      const frame = item as Record<string, unknown>;
      if (typeof frame.filename !== "string") return [];
      try {
        const url = new URL(frame.filename);
        if (url.protocol !== "https:" || !FIRST_PARTY_HOSTS.has(url.hostname) || url.port ||
            !/^\/_expo\/static\/js\/web\/[\w-]+-[a-f0-9]{8,64}\.js$/.test(url.pathname)) return [];
        // PostHog cannot read the event at all if a frame has no `function`, so send a fixed one, never the real name.
        const clean: Record<string, unknown> = { platform: "web:javascript", filename: `${url.origin}${url.pathname}`, function: "?" };
        for (const key of ["lineno", "colno"]) {
          if (typeof frame[key] === "number" && Number.isSafeInteger(frame[key]) && (frame[key] as number) >= 0) clean[key] = frame[key];
        }
        if (typeof frame.chunk_id === "string" && /^[a-f0-9-]{36}$/i.test(frame.chunk_id)) clean.chunk_id = frame.chunk_id;
        return [clean];
      } catch { return []; }
    }) : [];
    return [{ type: typeof source.type === "string" && types.has(source.type) ? source.type : "Error", value: "[redacted]", stacktrace: { type: "raw", frames } }];
  });
  const distinctId = properties.distinct_id;
  // Which deployment and build, from fixed shapes only, so production's errors can be told from staging's.
  const context: Record<string, string> = {};
  for (const [key, shape] of EXCEPTION_CONTEXT) {
    const value = properties[key];
    if (typeof value === "string" && shape.test(value)) context[key] = value;
  }
  return {
    ...context,
    $exception_list: exceptions,
    ...(typeof distinctId === "string" && /^[a-z0-9-]{20,64}$/.test(distinctId) ? { distinct_id: distinctId } : {}),
    token: projectKey,
  };
}

export function cleanPostHogProperties(
  properties: Record<string, unknown>,
  projectKey: string,
  eventName?: string,
): Record<string, unknown> {
  if (eventName === "$exception") return cleanExceptionProperties(properties, projectKey);
  // rrweb's snapshot payload is already protected by the recorder-level text,
  // element-attribute and URL masks below. Walking/rebuilding it here would be
  // expensive and can corrupt the replay format.
  //
  // `token` is PostHog's own required ingest routing field. The shared
  // redactor quite correctly treats every token-shaped property as sensitive,
  // but replacing this one sends the event to no project at all. Do not trust
  // the event's copy: restore the public write-only project key from the
  // configuration closure after every ordinary property has been scrubbed.
  // Nested/user-supplied token fields still pass through the redactor.
  // `title` is the browser tab's, which the SDK adds to every page view; screens are counted by `$screen_name`.
  const { $snapshot_data: snapshot, $heatmap_data: heatmap, token: _transportToken, title: _pageTitle, ...ordinary } = properties;
  const clean = cleanVendorProperties(redactTelemetryValue(ordinary)) as Record<string, unknown>;
  // DOM text, classes and hrefs can hold note titles, phone numbers or capabilities.
  // Named product events identify controls; heatmaps need only coordinates.
  for (const key of Object.keys(clean)) {
    // data-ph-capture-attribute-* bypasses SDK masks. Keep no arbitrary DOM properties.
    if (eventName === "$autocapture" && !AUTOCAPTURE_PROPERTIES.has(key)) delete clean[key];
  }
  // The heatmap SDK keys its buffer by the RAW location.href, independently
  // of get_current_url. Admit only the public homepage and strip its query.
  if (heatmap && typeof heatmap === "object") {
    const points: Record<string, unknown[]> = {};
    for (const [address, value] of Object.entries(heatmap)) {
      try {
        const url = new URL(address);
        if (url.pathname !== "/" || !Array.isArray(value)) continue;
        const key = `${url.origin}/`;
        points[key] = [...(points[key] ?? []), ...value.map((point) => {
          const safe: Record<string, unknown> = {};
          if (point && typeof point === "object") for (const [name, field] of Object.entries(point)) {
            if (["x", "y", "target_width", "target_height", "viewport_width", "viewport_height"].includes(name) && typeof field === "number" && Number.isFinite(field)) safe[name] = field;
            if (name === "target_fixed" && typeof field === "boolean") safe[name] = field;
            if (name === "type" && ["click", "mousemove", "deadclick", "rageclick"].includes(String(field))) safe[name] = field;
          }
          return safe;
        })];
      } catch { /* An unknown URL never becomes a telemetry key. */ }
    }
    clean.$heatmap_data = points;
  }
  return snapshot === undefined
    ? { ...clean, token: projectKey }
    : { ...clean, token: projectKey, $snapshot_data: snapshot };
}

/**
 * Everything that keeps a recorded session unreadable, as a value.
 *
 * **Separated from `createAnalyticsClient` so it can be asserted on.** This
 * object is the entire privacy boundary for web session replay — the recorder
 * is deliberately ON here, and what makes that acceptable is `maskTextSelector`
 * and the four rules under it. It used to be a literal inside a function whose
 * first line is `await import("posthog-js")`, and a dynamic import is the one
 * construct this suite's transform cannot reduce to a `require`, so **no test
 * could reach it at all**. Returning it is what makes it checkable; nothing
 * about the configuration itself changed.
 */
export function postHogWebOptions({
  apiKey,
  host,
  replaySampleRate,
  pageOrigin,
  pagePath,
  isBot = () => false,
  queuedEventGuard,
}: {
  apiKey: string;
  host: string;
  replaySampleRate: number;
  /** Where the app is served from; `location.origin` in the browser. */
  pageOrigin?: string;
  pagePath?: string;
  /** Whether the SDK takes this browser for a bot. */
  isBot?: () => boolean;
  queuedEventGuard?: QueuedEventGuard;
}) {
  // Only the public homepage. The signed-in editor never gets DOM autocapture.
  const marketing = pagePath === "/";
  return {
    api_host: ingestHost(host, pageOrigin),
    ui_host: uiHost(host),
    autocapture: marketing ? {
      dom_event_allowlist: ["click" as const],
      css_selector_allowlist: ["[data-analytics-action]"],
    } : false as const,
    ip: false,
    mask_all_text: true,
    mask_all_element_attributes: true,
    capture_heatmaps: marketing,
    capture_exceptions: process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED !== "false",
    capture_pageview: false,
    capture_pageleave: true,
    save_campaign_params: false,
    save_referrer: false,
    // We use no feature flags. The request for them is not an event, so `before_send` never sees the person fields in
    // it. Not `advanced_disable_flags`: that also stops the project settings recording and heatmaps read.
    advanced_disable_feature_flags: true,
    enable_recording_console_log: false,
    disable_session_recording: false,
    // A page opened by a crawler or an automated browser is sent as `$bot_pageview`, which only the Usage page's
    // "Known bots" row reads. The setting also stops the SDK dropping a bot's other events, so `before_send` does.
    __preview_capture_bot_pageviews: true,
    person_profiles: "identified_only" as const,
    get_current_url: sanitizedCurrentUrl,
    before_send: (event: CaptureResult | null): CaptureResult | null => {
      if (event === null) return null;
      if (event.event !== BOT_EVENT && isBot()) return null;
      // Crash reporting and usage counting are independent privacy choices.
      if (event.event === "$exception" ? !preferences().crashReports : !preferences().screenCounts ||
          (event.event === "$snapshot" && !preferences().recordings)) return null;
      // Built from the fields PostHog needs, never copied: the SDK also puts person fields (`$set`, `$set_once`,
      // `$unset`) beside `properties`, and anything a later version adds there stays out until it is named here.
      const clean: CaptureResult = {
        uuid: event.uuid,
        event: event.event,
        properties: cleanPostHogProperties(event.properties, apiKey, event.event) as typeof event.properties,
        timestamp: event.timestamp,
      };
      queuedEventGuard?.remember(clean);
      return clean;
    },
    session_recording: {
      // Text includes rendered note bodies, not only inputs, so mask the whole DOM.
      maskAllInputs: true,
      maskTextSelector: "*",
      blockSelector: "img, video, canvas, input[type=file], [data-ph-block]",
      maskAttributeFn: maskReplayAttribute,
      slimDOMOptions: { comment: true },
      recordCrossOriginIframes: false,
      maskCapturedNetworkRequestFn: (request: CapturedNetworkRequest) => ({
        ...request,
        name: sanitizedCurrentUrl(request.name ?? ""),
        requestHeaders: undefined,
        requestBody: undefined,
        responseHeaders: undefined,
        responseBody: undefined,
      }),
      sampleRate: replaySampleRate,
    },
  };
}

/** Disable listeners and discard their in-memory buffer as soon as counts are off. */
export function setWebCapturing(
  client: Pick<PostHog, "set_config" | "opt_in_capturing" | "opt_out_capturing">,
  enabled: boolean,
  pagePath: string,
  keepErrors = false,
): void {
  client.set_config({
    capture_heatmaps: enabled && pagePath === "/",
    autocapture: enabled && pagePath === "/" ? {
      dom_event_allowlist: ["click"], css_selector_allowlist: ["[data-analytics-action]"],
    } : false,
  });
  if (enabled || keepErrors) client.opt_in_capturing();
  else client.opt_out_capturing();
}

/** `identify` leaves `$user_id` behind; without one there is no account to forget, and a reset would mint a new visitor. */
export function forgetAccount(client: Pick<PostHog, "get_property" | "reset">): void {
  if (client.get_property("$user_id") !== undefined) client.reset();
}

/** Starts the SDK it is given, so a test can start the real one. */
export function startPostHog(posthog: PostHog, options: Omit<Parameters<typeof postHogWebOptions>[0], "isBot">): PostHog {
  const guard = createQueuedEventGuard();
  onPreferencesChange(guard.changed);
  const send = posthog._send_request.bind(posthog);
  posthog._send_request = (request) => {
    const data = request.data;
    // Leave feature-flag and other non-event SDK requests alone.
    if (Array.isArray(data) && data.some((item) => item && typeof item === "object" && "event" in item)) {
      const allowed = guard.filter(data);
      if (allowed.length === 0) return;
      request = { ...request, data: allowed as typeof data };
    } else if (data && typeof data === "object" && "event" in data && guard.filter([data]).length === 0) {
      return;
    }
    send(request);
  };
  return posthog.init(options.apiKey, postHogWebOptions({ ...options, queuedEventGuard: guard, isBot: () => posthog._is_bot() === true })) as PostHog;
}

export async function createAnalyticsClient({
  apiKey,
  host,
  replaySampleRate,
}: {
  apiKey: string;
  host: string;
  replaySampleRate: number;
}): Promise<AnalyticsClient> {
  const { default: posthog } = await import("posthog-js");
  const client = startPostHog(posthog, { apiKey, host, replaySampleRate, pageOrigin: location.origin, pagePath: location.pathname });

  return {
    ready: async () => {},
    captureException: (error, sentryEventId) =>
      client.captureException(error, sentryEventId === undefined ? undefined : { sentry_event_id: sentryEventId })?.uuid,
    capture: (name, properties) => {
      client.capture(name, properties, {
        send_instantly: ["signup_result", "signin_code_result", "tex_messages_opened", "landing_cta_clicked"].includes(name),
      });
    },
    screen: (name) => {
      // Navigation must not re-enable DOM collection after the user opts out.
      const page = postHogWebOptions({ apiKey, host, replaySampleRate, pageOrigin: location.origin,
        pagePath: preferences().screenCounts ? name : undefined });
      client.set_config({ autocapture: page.autocapture, capture_heatmaps: page.capture_heatmaps });
      client.capture("$screen", { $screen_name: name });
      // Expo Router owns navigation. One explicit pageview per screen also
      // powers PostHog Web Analytics and pageleave/scroll-depth calculations.
      client.capture("$pageview", { $screen_name: name });
    },
    register: (properties) => client.register(properties),
    identify: (userId) => client.identify(userId),
    reset: () => client.reset(),
    forgetAccount: () => forgetAccount(client),
    getSessionId: () => client.get_session_id(),
    setCapturing: (enabled) => {
      setWebCapturing(client, enabled, location.pathname,
        process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED !== "false" && preferences().crashReports);
    },
    stopRecording: () => client.stopSessionRecording(),
  };
}
