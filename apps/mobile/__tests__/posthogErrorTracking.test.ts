import { expect, jest, test } from "@jest/globals";
import type { CaptureResult } from "posthog-js";

jest.mock("../features/observability/preferences", () => ({
  preferences: jest.fn(),
}));

import { preferences } from "../features/observability/preferences";
import { hasSentryNativeRuntime, postHogWebOptions, setWebCapturing } from "../features/observability/runtime.web";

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

test("the web switch restores Sentry and disables exception autocapture", () => {
  const previous = process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED;
  try {
    process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = "false";
    expect(hasSentryNativeRuntime()).toBe(true);
    expect(options().capture_exceptions).toBe(false);
    process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = "true";
    expect(hasSentryNativeRuntime()).toBe(false);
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
