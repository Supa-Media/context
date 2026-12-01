import { describe, expect, test } from "@jest/globals";
import {
  describeGoogleStartFailure,
  forgetGoogleCompletionSecret,
  GOOGLE_CALLBACK_PATH,
  googleRedirectOrigins,
  googleRedirectUri,
  isGoogleAuthorizeUrl,
  parseGoogleCallback,
  peekGoogleCompletionSecret,
  rememberGoogleCompletionSecret,
  stateFromGoogleAuthorizeUrl,
} from "../features/console/google/google";
import { ConvexError } from "convex/values";

describe("Google connect helpers", () => {
  test("the callback path matches the registered web origins", () => {
    expect(googleRedirectUri("https://context.lc")).toBe(
      `https://context.lc${GOOGLE_CALLBACK_PATH}`,
    );
    expect(googleRedirectUri("http://localhost:4601")).toBe(
      `http://localhost:4601${GOOGLE_CALLBACK_PATH}`,
    );
    expect(googleRedirectUri("https://attacker.invalid")).toBeNull();
    expect(googleRedirectUri(null)).toBeNull();
  });

  test("a build's own origin (staging's) finishes connect, and nothing looser does", () => {
    const staging = googleRedirectOrigins("https://staging.fake-host.test");
    expect(googleRedirectUri("https://staging.fake-host.test", staging)).toBe(
      `https://staging.fake-host.test${GOOGLE_CALLBACK_PATH}`,
    );
    expect(googleRedirectUri("https://context.lc", staging)).toBe(`https://context.lc${GOOGLE_CALLBACK_PATH}`);
    expect(googleRedirectUri("https://staging.fake-host.test.evil.example", staging)).toBeNull();
    // Without the build's origin, staging is not an answer.
    expect(googleRedirectUri("https://staging.fake-host.test", googleRedirectOrigins(undefined))).toBeNull();
    // Only an exact https origin is taken from the build.
    expect(googleRedirectOrigins("http://staging.fake-host.test")).toEqual(["https://context.lc", "http://localhost:4601"]);
    expect(googleRedirectOrigins("https://staging.fake-host.test/path")).toEqual(["https://context.lc", "http://localhost:4601"]);
    expect(googleRedirectOrigins("https://user@staging.fake-host.test")).toEqual(["https://context.lc", "http://localhost:4601"]);
    expect(googleRedirectOrigins("not a url")).toEqual(["https://context.lc", "http://localhost:4601"]);
    expect(googleRedirectOrigins("https://context.lc")).toEqual(["https://context.lc", "http://localhost:4601"]);
  });

  test("only a Google consent URL is followed", () => {
    expect(isGoogleAuthorizeUrl("https://accounts.google.com/o/oauth2/v2/auth")).toBe(true);
    expect(isGoogleAuthorizeUrl("https://evil.example/o/oauth2/v2/auth")).toBe(false);
    expect(isGoogleAuthorizeUrl("javascript:alert(1)")).toBe(false);
  });

  test("on a preview, accepts only that preview's own Google emulator", () => {
    const preview = "https://context-router-pr42.fake-sub.workers.dev";
    expect(googleRedirectUri(preview)).toBe(`${preview}/connect/google`);
    expect(googleRedirectUri("https://context-router-pr42.fake-sub.workers.dev.evil.example")).toBeNull();
    const emulated = "https://context-emulators-pr42.fake-sub.workers.dev/google/o/oauth2/v2/auth?state=s";
    expect(isGoogleAuthorizeUrl(emulated, preview)).toBe(true);
    expect(isGoogleAuthorizeUrl(emulated, "https://context.lc")).toBe(false);
    expect(isGoogleAuthorizeUrl(emulated, null)).toBe(false);
    expect(isGoogleAuthorizeUrl("https://context-emulators-pr43.fake-sub.workers.dev/google/o/oauth2/v2/auth", preview)).toBe(false);
    expect(isGoogleAuthorizeUrl("https://context-emulators-pr42.other-sub.workers.dev/google/o/oauth2/v2/auth", preview)).toBe(false);
    expect(isGoogleAuthorizeUrl("https://context-emulators-pr42.fake-sub.workers.dev/resend/emails", preview)).toBe(false);
  });

  test("the OAuth state carries the browser-only completion secret lookup", () => {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => values.delete(key),
        setItem: (key: string, value: string) => values.set(key, value),
      },
    });
    const authorizeUrl = "https://accounts.google.com/o/oauth2/v2/auth?state=state-1";
    expect(stateFromGoogleAuthorizeUrl(authorizeUrl)).toBe("state-1");
    expect(rememberGoogleCompletionSecret("state-1", "completion-1")).toBe(true);
    // Read without removing: a remounted callback must still find it.
    expect(peekGoogleCompletionSecret("state-1")).toBe("completion-1");
    expect(peekGoogleCompletionSecret("state-1")).toBe("completion-1");
    expect(peekGoogleCompletionSecret("state-2")).toBeNull();
    forgetGoogleCompletionSecret("state-1");
    expect(peekGoogleCompletionSecret("state-1")).toBeNull();
  });

  test("a callback needs both code and state", () => {
    expect(parseGoogleCallback({ code: "code", state: "state" })).toEqual({
      kind: "ready",
      code: "code",
      state: "state",
    });
    expect(parseGoogleCallback({ code: "code" })).toEqual({ kind: "incomplete" });
    expect(parseGoogleCallback({ error: "access_denied", state: "state" })).toEqual({
      kind: "cancelled",
    });
  });

  test("start failures keep deployment misconfiguration visible", () => {
    expect(
      describeGoogleStartFailure(
        new ConvexError({
          code: "MAIL_CONNECT_NOT_CONFIGURED",
          message: "Google connect is not configured on this deployment.",
        }),
      ),
    ).toEqual({
      kind: "failed",
      headline: "Google OAuth is not set up here",
      message: "Google connect is not configured on this deployment.",
    });
    expect(describeGoogleStartFailure(new Error("network"))).toEqual({
      kind: "failed",
      headline: "Could not start Google",
      message: "Google did not start the connection. Try again.",
    });
    expect(
      describeGoogleStartFailure(
        new ConvexError({
          code: "NOT_PERSONAL_OWNER",
          message: "Only the owner of your own personal context can connect a Google account to it.",
        }),
      ),
    ).toEqual({
      kind: "failed",
      headline: "Only an owner can connect Google",
      message: "Ask an owner of this context to connect the Google account.",
    });
  });
});
