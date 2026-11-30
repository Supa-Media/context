import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import * as reviewerAccountModule from "../functions/lib/reviewerAccount";

import { isProductionTestAccount, testAccountEmail, testAccountAddress } from "../functions/lib/testAccount";

const TEST_ACCOUNT_EMAIL = testAccountAddress() as string;
import {
  DIRECTORY_REVIEW_EMAIL,
  GOOGLE_REVIEW_EMAIL,
  REVIEWER_EMAIL,
  directoryReviewTestEmail,
  isDirectoryReviewEmail,
  reviewerTestEmail,
} from "../functions/lib/reviewerAccount";

/**
 * The CUJ and reviewer accounts' providers carry no code at all (CASA 1.2.1,
 * 1.3.1, 1.3.2, 1.3.4; 2026-11-11). They are always registered, each for its
 * own address, and open only with a code staff issue
 * (`issuedSignInCodes.test.ts` proves the codes' rules).
 */
const RETIRED = [
  "REVIEWER_SIGNIN_CODE",
  "DIRECTORY_REVIEW_SIGNIN_CODE",
  "APP_REVIEW_SIGNIN_CODE",
  "GOOGLE_REVIEW_SIGNIN_CODE",
  "TEST_ACCOUNT_SIGNIN_CODE",
  "TEST_OTP_EMAIL",
  "TEST_OTP_CODE",
];

describe("the exception accounts' providers", () => {
  test("each names one address and a provider of its own, and no code", () => {
    const all = [...testAccountEmail(), ...reviewerTestEmail(), ...directoryReviewTestEmail()];
    expect(all).toEqual([
      { email: TEST_ACCOUNT_EMAIL, id: "test-email" },
      { email: REVIEWER_EMAIL, id: "test-email-reviewer" },
      { email: DIRECTORY_REVIEW_EMAIL, id: "test-email-directory-review" },
    ]);
    for (const entry of all) expect(entry).not.toHaveProperty("code");
    expect(new Set(all.map((entry) => entry.id)).size).toBe(all.length);
  });

  test("only the CUJ account carries test privileges", () => {
    for (const email of [REVIEWER_EMAIL, DIRECTORY_REVIEW_EMAIL, GOOGLE_REVIEW_EMAIL]) {
      expect(isProductionTestAccount({ email, emailVerificationTime: 1 })).toBe(false);
    }
  });
});

describe("Google's reviewer has no issued-code provider", () => {
  test("no testEmail provider names google-review, and no export builds one", () => {
    const auth = readFileSync(new URL("../auth.ts", import.meta.url), "utf8");
    expect(auth).not.toContain("googleReviewTestEmail");
    expect(auth).not.toContain("test-email-google-review");
    expect(testAccountEmail().map((entry) => entry.email)).not.toContain(GOOGLE_REVIEW_EMAIL);
    expect(Object.keys(reviewerAccountModule)).not.toContain("googleReviewTestEmail");
    expect(Object.keys(reviewerAccountModule)).not.toContain("GOOGLE_REVIEW_PROVIDER_ID");
  });
});

describe("no fixed sign-in code is read from anywhere", () => {
  test("the retired code variables are read by no function", () => {
    const files = [
      "../auth.ts",
      "../functions/lib/reviewerAccount.ts",
      "../functions/lib/testAccount.ts",
      "../functions/phoneSignIn.ts",
    ];
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      for (const name of RETIRED) expect(source, `${file} reads ${name}`).not.toContain(name);
    }
  });

  test("the auth patch mints no fixed or environment-named code", () => {
    const patch = readFileSync(new URL("../../../patches/@convex-dev__auth.patch", import.meta.url), "utf8");
    const added = patch.split("\n").filter((line) => line.startsWith("+")).join("\n");
    expect(added).not.toContain("TEST_OTP_");
    expect(added).not.toContain("000000");
    expect(added).not.toContain("stagingPersona");
  });

  test("auth.ts writes no six-digit code", () => {
    const source = readFileSync(new URL("../auth.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/code\s*(:|===)\s*"\d{6}"/);
  });
});

describe("the directory-review account", () => {
  test("isDirectoryReviewEmail names only that address", () => {
    expect(isDirectoryReviewEmail(DIRECTORY_REVIEW_EMAIL)).toBe(true);
    expect(isDirectoryReviewEmail(DIRECTORY_REVIEW_EMAIL.toUpperCase())).toBe(true);
    expect(isDirectoryReviewEmail(` ${DIRECTORY_REVIEW_EMAIL} `)).toBe(true);
    expect(isDirectoryReviewEmail(REVIEWER_EMAIL)).toBe(false);
    expect(isDirectoryReviewEmail(GOOGLE_REVIEW_EMAIL)).toBe(false);
    expect(isDirectoryReviewEmail(`${DIRECTORY_REVIEW_EMAIL}.evil.test`)).toBe(false);
    expect(isDirectoryReviewEmail(undefined)).toBe(false);
  });
});
