import { expect, test } from "@jest/globals";
import { appLabel, OFF_RETRY_MS, offMark, shouldReport } from "../features/auth/useSignInDevice";
import { accountOfToken, sessionOfToken } from "../features/auth/sessionOfToken";
import { sessionTitle } from "../features/console/settings/panels/AccountSafetyCard";

/**
 * Sign-in alerts step 2 (SUPA-5): the app reports its device once per session,
 * keyed by the session its token names, and Account › Signed in shows the
 * device's label, never its id.
 */

function token(sub: string): string {
  const b64 = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b64({ alg: "RS256" })}.${b64({ sub })}.signature`;
}

test("the session is read from the token's subject, and anything else is none", () => {
  expect(sessionOfToken(token("k17abc123|k57session99"))).toBe("k57session99");
  expect(sessionOfToken(token("k17abc123"))).toBeNull();
  expect(accountOfToken(token("k17abc123|k57session99"))).toBe("k17abc123");
  expect(accountOfToken(token("not an id|k57session99"))).toBeNull();
  expect(accountOfToken(null)).toBeNull();
  expect(sessionOfToken("not-a-token")).toBeNull();
  expect(sessionOfToken(null)).toBeNull();
});

test("the app names itself by platform, in plain words", () => {
  expect(appLabel("ios")).toBe("Context app on iPhone");
  expect(appLabel("android")).toBe("Context app on Android");
  expect(appLabel("web")).toBe("Context app");
});

test("Signed in shows the label beside This device or Another device", () => {
  expect(sessionTitle({ current: true, label: "Chrome on Mac" })).toBe("This device · Chrome on Mac");
  expect(sessionTitle({ current: false })).toBe("Another device");
});

test("a session reports once; with the flag off it asks again a day later, not on every load", () => {
  const now = 1_000_000_000;
  expect(shouldReport(null, "s1", now)).toBe(true);
  expect(shouldReport("s1", "s1", now)).toBe(false);
  expect(shouldReport("s0", "s1", now)).toBe(true);
  expect(shouldReport(offMark("s1", now), "s1", now + 60_000)).toBe(false);
  expect(shouldReport(offMark("s1", now), "s1", now + OFF_RETRY_MS)).toBe(true);
  expect(shouldReport(offMark("s0", now), "s1", now + 60_000)).toBe(true);
});
