import { expect, test } from "@jest/globals";
import { appLabel, sessionOfToken } from "../features/auth/useSignInDevice";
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
