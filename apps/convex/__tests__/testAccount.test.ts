import { describe, expect, test, vi } from "vitest";
import { isProductionTestAccount, testAccountAddress, testAccountEmail } from "../functions/lib/testAccount";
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

  test("unset, no address is the CUJ account: no provider, privilege, issued code or exemption", () => {
    vi.stubEnv("TEST_ACCOUNT_EMAIL", "");
    try {
      expect(testAccountEmail()).toEqual([]);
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
