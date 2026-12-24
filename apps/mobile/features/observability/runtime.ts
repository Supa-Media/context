import { NativeModules } from "react-native";
import type { PostHog, PostHogOptions } from "posthog-react-native";
import { redactTelemetryValue, telemetryRoute } from "./privacy";
import type { AnalyticsClient } from "./types";

type BeforeSend = Extract<NonNullable<PostHogOptions["before_send"]>, (...args: never[]) => unknown>;
type SdkEvent = NonNullable<Parameters<BeforeSend>[0]>;
type SdkProperties = NonNullable<SdkEvent["properties"]>;
type StorageKey = Parameters<PostHog["getPersistedProperty"]>[0];

/**
 * Event properties as they may leave the phone. The SDK adds some of its own: `url` on `Application Opened` is
 * the whole address that opened the app, so it is dropped rather than cleaned, and so are the person fields. We
 * send none of them on purpose.
 */
export function cleanNativeProperties(properties: SdkProperties): SdkProperties {
  const { url: _url, $set: _set, $set_once: _setOnce, $unset: _unset, ...ordinary } = properties;
  const clean = redactTelemetryValue(ordinary) as SdkProperties;
  // Already a route name; the text rules would rename some of those, and this leaves a clean one as it is.
  if (typeof ordinary.$screen_name === "string") clean.$screen_name = telemetryRoute(ordinary.$screen_name);
  return clean;
}

/** Built from the fields PostHog needs, never copied, so a field a later SDK adds stays out until named here. */
export const cleanNativeEvent: BeforeSend = (event) =>
  event === null
    ? null
    : {
        uuid: event.uuid,
        event: event.event,
        properties: cleanNativeProperties(event.properties ?? {}),
        timestamp: event.timestamp,
      };

/** The SDK's event queues in its saved file (`PostHogPersistedProperty`, which the package does not export). */
const EVENT_QUEUES: ReadonlySet<string> = new Set(["queue", "ai_queue", "ai_capture_queue"]);

/**
 * The SDK with its saved queue cleaned as it is read. `before_send` runs when an event is queued, not when it is
 * sent, so an event an earlier version of the app queued and never sent would otherwise go out as it was saved.
 */
export function withCleanQueue(Base: typeof PostHog): typeof PostHog {
  const cleaned = new WeakSet<object>();
  return class extends Base {
    override getPersistedProperty<T>(key: StorageKey): T | undefined {
      const value = super.getPersistedProperty<T>(key);
      if (!EVENT_QUEUES.has(key) || !Array.isArray(value)) return value;
      for (const item of value as Array<{ message?: { properties?: SdkProperties } } | null>) {
        const message = item?.message;
        if (!message?.properties || cleaned.has(message)) continue;
        // In place: the SDK saves and sends this same object.
        message.properties = cleanNativeProperties(message.properties);
        cleaned.add(message);
      }
      return value;
    }
  };
}

/** New native builds have the module; old builds receiving an OTA update do not. */
export function hasSentryNativeRuntime(): boolean {
  return NativeModules.RNSentry !== undefined;
}

/**
 * The native client's options, as a value — see the web half for why.
 *
 * The decision that matters is `enableSessionReplay: false`, and it was held
 * only by a test grepping this file's **source text** for that literal. A
 * string match passes if the line moves into a comment and cannot see the value
 * being overridden afterwards; the option is returned here so the assertion can
 * read what the SDK is actually handed.
 */
export function postHogNativeOptions({ host }: { host: string }) {
  return {
    host,
    captureAppLifecycleEvents: true,
    // In the options, not added later: the SDK queues its first events while it starts.
    before_send: cleanNativeEvent,
    // PostHog can mask native inputs, images and WebViews, but not every
    // rendered React Native text label. Context names and other private UI
    // therefore make native replay unsafe until the SDK has a global text mask.
    enableSessionReplay: false,
    errorTracking: { autocapture: false },
    capturePushNotificationOpened: false,
    capturePushNotificationSubscriptions: false,
  };
}

/**
 * `production`, `staging` or `development`, sent with every event so the one
 * PostHog project the three share can be told apart (`runtime.web.ts` for
 * the web's). A native build knows which site it was built against.
 */
export function analyticsEnvironment(): string {
  if (__DEV__) return "development";
  return (process.env.EXPO_PUBLIC_SITE_ORIGIN ?? "").includes("staging") ? "staging" : "production";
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
  const { PostHog } = await import("posthog-react-native");
  const client = new (withCleanQueue(PostHog))(apiKey, postHogNativeOptions({ host }));

  // Kept in the cross-platform constructor contract so web and native share
  // one caller. Native replay is deliberately disabled above.
  void replaySampleRate;

  return {
    ready: () => client.ready(),
    capture: (name, properties) => {
      void client.capture(name, properties);
    },
    screen: (name) => {
      void client.screen(name);
    },
    register: (properties) => void client.register(properties),
    identify: (userId) => client.identify(userId),
    reset: () => client.reset(),
    // `identify` moves the distinct id off the anonymous one; still equal means there is no account to forget.
    forgetAccount: () => {
      if (client.getDistinctId() !== client.getAnonymousId()) client.reset();
    },
    getSessionId: () => client.getSessionId(),
    setCapturing: (enabled) => {
      void (enabled ? client.optIn() : client.optOut());
    },
    // Native replay is never started (see `postHogNativeOptions`).
    stopRecording: () => {},
  };
}
