import { describe, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { isProductionTestAccount, testAccountAddress } from "../functions/lib/testAccount";
import { issueTarget } from "../functions/lib/issuedSignInCodes";
import { isExemptEmail } from "../functions/lib/phoneCheck";
import { excludedFromFounding } from "../functions/lib/billing/founding";

const TEST_ACCOUNT_EMAIL = testAccountAddress() as string;

describe("production test account boundary", () => {
  test("accepts only the verified configured address", () => {
    expect(isProductionTestAccount({ email: TEST_ACCOUNT_EMAIL, emailVerificationTime: 1 })).toBe(true);
    expect(isProductionTestAccount({ email: " CUJ@Example.Test ", emailVerificationTime: 1 })).toBe(true);
    expect(isProductionTestAccount({ email: TEST_ACCOUNT_EMAIL })).toBe(false);
    expect(isProductionTestAccount({ email: "customer@example.com", emailVerificationTime: 1 })).toBe(false);
    expect(isProductionTestAccount(null)).toBe(false);
  });

  test("the address comes from the deployment's variable, never from source", () => {
    expect(testAccountAddress({ TEST_ACCOUNT_EMAIL: "  Someone@Example.Test " })).toBe("someone@example.test");
    expect(testAccountAddress({})).toBeUndefined();
    expect(testAccountAddress({ TEST_ACCOUNT_EMAIL: "   " })).toBeUndefined();
    expect(testAccountAddress({ TEST_ACCOUNT_EMAIL: "not-an-address" })).toBeUndefined();
  });

  test("the CUJ account signs in with mailed codes: no provider of its own, and an issued code goes under the ordinary one", () => {
    // Its own provider (2026-11-11) never mailed a code, so the test inbox
    // waited for mail that was never sent (2026-11-30).
    const auth = readFileSync(new URL("../auth.ts", import.meta.url), "utf8");
    expect(auth).not.toContain("testAccountEmail");
    expect(issueTarget(TEST_ACCOUNT_EMAIL)).toEqual({ email: TEST_ACCOUNT_EMAIL, provider: "email", lifetimeMs: 10 * 60 * 1000 });
  });

  test("unset, no address is the CUJ account: no provider, privilege, issued code or exemption", () => {
    vi.stubEnv("TEST_ACCOUNT_EMAIL", "");
    try {
      expect(isProductionTestAccount({ email: TEST_ACCOUNT_EMAIL, emailVerificationTime: 1 })).toBe(false);
      expect(isProductionTestAccount({ email: "", emailVerificationTime: 1 })).toBe(false);
      expect(isExemptEmail(TEST_ACCOUNT_EMAIL, {})).toBe(false);
      expect(excludedFromFounding({ email: TEST_ACCOUNT_EMAIL }, {})).toBe(false);
      expect(issueTarget(TEST_ACCOUNT_EMAIL, {})).toHaveProperty("refused");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
