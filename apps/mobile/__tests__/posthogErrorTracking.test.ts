import { expect, jest, test } from "@jest/globals";
import type { CaptureResult } from "posthog-js";

jest.mock("../features/observability/preferences", () => ({
  preferences: jest.fn(),
  onPreferencesChange: jest.fn(),
}));

import { onPreferencesChange, preferences } from "../features/observability/preferences";
import { hasSentryNativeRuntime, postHogWebOptions, setWebCapturing, startPostHog } from "../features/observability/runtime.web";

const prefs = jest.mocked(preferences);
const options = () => postHogWebOptions({ apiKey: "phc_fixture", host: "https://us.i.posthog.com", replaySampleRate: 0 });
const event = (name: string) => ({ uuid: "fixture-event-id", event: name, properties: {
  $exception_list: [{ type: "Error", value: "Fictional private note title" }],
  token: "phc_fixture",
} } as CaptureResult);

test("web exceptions and usage obey independent choices and exceptions are scrubbed", () => {
  const beforeSend = options().before_send;
  prefs.mockReturnValue({ crashReports: true, screenCounts: false, recordings: false });
  expect(beforeSend(event("$pageview"))).toBeNull();
  const sent = beforeSend(event("$exception"));
  expect(sent).not.toBeNull();
  expect(JSON.stringify(sent)).not.toContain("Fictional private note title");
  prefs.mockReturnValue({ crashReports: false, screenCounts: true, recordings: false });
  expect(beforeSend(event("$exception"))).toBeNull();
  expect(beforeSend(event("$pageview"))).not.toBeNull();
});

test("the web switch keeps Sentry during the parallel run and enables exception autocapture", () => {
  const previous = process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED;
  try {
    process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = "false";
    expect(hasSentryNativeRuntime()).toBe(true);
    expect(options().capture_exceptions).toBe(false);
    process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = "true";
    expect(hasSentryNativeRuntime()).toBe(true);
    expect(options().capture_exceptions).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED;
    else process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = previous;
  }
});

test("errors are captured unless switched off, and Sentry's web copy ends on its own switch", () => {
  const previous = [process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED, process.env.EXPO_PUBLIC_SENTRY_WEB];
  try {
    delete process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED;
    expect(options().capture_exceptions).toBe(true);
    process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = ""; // an unset repository variable
    expect(options().capture_exceptions).toBe(true);
    process.env.EXPO_PUBLIC_SENTRY_WEB = "";
    expect(hasSentryNativeRuntime()).toBe(true);
    process.env.EXPO_PUBLIC_SENTRY_WEB = "off";
    expect(hasSentryNativeRuntime()).toBe(false);
  } finally {
    if (previous[0] === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED;
    else process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = previous[0];
    if (previous[1] === undefined) delete process.env.EXPO_PUBLIC_SENTRY_WEB;
    else process.env.EXPO_PUBLIC_SENTRY_WEB = previous[1];
  }
});

test("an exception keeps its deployment, build and Sentry id, and only in their fixed shapes", () => {
  prefs.mockReturnValue({ crashReports: true, screenCounts: true, recordings: false });
  const known = { app_env: "production", app_product: "context", app_build: "7677321184be", sentry_event_id: "a".repeat(32) };
  const sent = event("$exception");
  Object.assign(sent.properties, known, { note_title: "Fictional private note title" });
  expect(options().before_send(sent)?.properties).toMatchObject(known);
  expect(JSON.stringify(options().before_send(sent))).not.toContain("Fictional private note title");
  const odd = event("$exception");
  for (const key of Object.keys(known)) odd.properties[key] = "Fictional private note title";
  const clean = options().before_send(odd);
  expect(JSON.stringify(clean)).not.toContain("Fictional private note title");
  for (const key of Object.keys(known)) expect(clean?.properties).not.toHaveProperty(key);
});

/**
 * What PostHog's reader insists on for a web frame (RawJSFrame in PostHog's
 * rust/cymbal, langs/js.rs): `function` is a required string. One frame without
 * it and the whole event is stored unread: no source, no issue, so no alert.
 */
const readable = (frame: Record<string, unknown>) =>
  frame.platform === "web:javascript" && typeof frame.function === "string";

test("every frame we send can be read by PostHog, and none carries its real function name", () => {
  prefs.mockReturnValue({ crashReports: true, screenCounts: true, recordings: false });
  const sent = event("$exception");
  const filename = "https://context.lc/_expo/static/js/web/entry-abcdef0123456789.js";
  const chunk = "018bcfe5-6800-7000-8000-000000000000";
  sent.properties.$exception_list = [{ type: "Error", value: "Fictional private note title", stacktrace: { type: "raw", frames: [
    { platform: "web:javascript", filename, lineno: 12, colno: 34, chunk_id: chunk, function: "fictionalPrivateName" },
    { platform: "web:javascript", filename, lineno: 56, colno: 78, chunk_id: chunk },
  ] } }];
  const clean = options().before_send(sent);
  const frames = clean?.properties.$exception_list[0].stacktrace.frames as Record<string, unknown>[];
  expect(frames).toHaveLength(2);
  expect(frames.filter((frame) => !readable(frame))).toEqual([]);
  expect(new Set(frames.map((frame) => frame.function)).size).toBe(1);
  expect(frames[0]).toMatchObject({ filename, lineno: 12, colno: 34, chunk_id: chunk });
  expect(JSON.stringify(clean)).not.toContain("fictionalPrivateName");
});

test("turning off usage disables DOM capture while keeping errors enabled", () => {
  const client = { set_config: jest.fn(), opt_in_capturing: jest.fn(), opt_out_capturing: jest.fn() };
  setWebCapturing(client, false, "/", true);
  expect(client.set_config).toHaveBeenCalledWith({ capture_heatmaps: false, autocapture: false });
  expect(client.opt_in_capturing).toHaveBeenCalled();
  expect(client.opt_out_capturing).not.toHaveBeenCalled();
});

test("queued events are dropped after their category is opted out, even after opting back in", () => {
  const { createQueuedEventGuard } = require("../features/observability/runtime.web") as typeof import("../features/observability/runtime.web");
  prefs.mockReturnValue({ crashReports: true, screenCounts: true, recordings: false });
  const guard = createQueuedEventGuard();
  const error = event("$exception");
  const usage = event("$pageview");
  guard.remember(error);
  guard.remember(usage);
  guard.changed({ crashReports: false, screenCounts: true, recordings: false });
  guard.changed({ crashReports: true, screenCounts: true, recordings: false });
  expect(guard.filter([error, usage])).toEqual([usage]);
  const nextError = event("$exception");
  guard.remember(nextError);
  guard.changed({ crashReports: true, screenCounts: false, recordings: false });
  expect(guard.filter([usage, nextError])).toEqual([nextError]);
});

test("transport filters stale events from a mixed batch and a retry", () => {
  const enabled = { crashReports: true, screenCounts: true, recordings: true };
  prefs.mockReturnValue(enabled);
  const send = jest.fn();
  let beforeSend!: ReturnType<typeof postHogWebOptions>["before_send"];
  const client = {
    _send_request: send,
    _is_bot: () => false,
    init: (_key: string, options: ReturnType<typeof postHogWebOptions>) => {
      beforeSend = options.before_send;
      return client;
    },
  };
  startPostHog(client as never, { apiKey: "phc_fixture", host: "https://us.i.posthog.com", replaySampleRate: 0 });
  const error = beforeSend(event("$exception"));
  const usage = beforeSend(event("$pageview"));
  const replay = beforeSend(event("$snapshot"));
  const changed = jest.mocked(onPreferencesChange).mock.calls.at(-1)![0];
  changed({ ...enabled, crashReports: false, recordings: false });
  changed(enabled);
  client._send_request({ data: [error, usage, replay] } as never);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({ data: [usage] });
  client._send_request({ data: error } as never);
  expect(send).toHaveBeenCalledTimes(1);
});
