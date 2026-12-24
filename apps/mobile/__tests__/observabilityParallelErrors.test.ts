import { expect, jest, test } from "@jest/globals";

jest.mock("react-native", () => ({ Platform: { OS: "web" } }));
jest.mock("../features/observability/runtime", () => ({
  analyticsEnvironment: () => "development", hasSentryNativeRuntime: () => true,
  createAnalyticsClient: jest.fn(),
}));
jest.mock("../features/observability/activity", () => ({ recordActivity: jest.fn() }));
jest.mock("../features/observability/vitals", () => ({ noteVital: jest.fn() }));
jest.mock("../features/observability/preferences", () => {
  const current = { screenCounts: true, recordings: false, crashReports: true };
  return { preferences: () => current, loadPreferences: async () => current, onPreferencesChange: jest.fn() };
});

test("both reporters receive errors queued while they start", async () => {
  process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED = "true";
  process.env.EXPO_PUBLIC_POSTHOG_KEY = "phc_fixture";
  process.env.EXPO_PUBLIC_SENTRY_DSN = "https://fixture@example.invalid/1";
  (globalThis as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
  const captureException = jest.fn(() => "posthog-id");
  const client = {
    ready: async () => {}, register: jest.fn(), identify: jest.fn(), forgetAccount: jest.fn(),
    setCapturing: jest.fn(), stopRecording: jest.fn(), getSessionId: () => "session", captureException,
  };
  const runtime = require("../features/observability/runtime");
  runtime.createAnalyticsClient.mockResolvedValue(client);
  const telemetry = require("../features/observability/client");
  const sentryCapture = jest.fn(() => "sentry-id");
  const sdk = { init: jest.fn(), setUser: jest.fn(), withScope: (fn: (scope: { setTag: (...args: unknown[]) => void; setContext: (...args: unknown[]) => void }) => void) => fn({ setTag: jest.fn(), setContext: jest.fn() }), captureException: sentryCapture };
  telemetry.sentryLoader.load = async () => sdk;
  const error = new Error("fixture");
  telemetry.reportError(error);
  await telemetry.initObservability();
  expect(sentryCapture).toHaveBeenCalledWith(error);
  expect(captureException).toHaveBeenCalledWith(error, undefined);
  // One reference finds the error in either tool: the person's report holds Sentry's id, and PostHog's copy carries it.
  expect(telemetry.reportError(error)).toBe("sentry-id");
  expect(captureException).toHaveBeenLastCalledWith(error, "sentry-id");
  // With Sentry's web copy ended, the reference is PostHog's own.
  sentryCapture.mockReturnValue(undefined as unknown as string);
  expect(telemetry.reportError(error)).toBe("posthog-id");
  delete process.env.EXPO_PUBLIC_POSTHOG_ERRORS_ENABLED;
  delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
  delete process.env.EXPO_PUBLIC_SENTRY_DSN;
});
