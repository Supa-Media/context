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
