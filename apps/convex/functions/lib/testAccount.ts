type Env = Record<string, string | undefined>;

/**
 * The production-only CUJ account's address. It must never hold customer data.
 *
 * Read from the deployment's `TEST_ACCOUNT_EMAIL` (a GitHub variable on the
 * staging and production environments, pushed by the Convex deploy), never
 * written here: this repository is public, and a real inbox does not belong in
 * it. Unset, as on a preview or a self-hosted deployment, there is no CUJ
 * account: no address gets its provider, its privileges or its exemptions.
 */
export function testAccountAddress(env: Env = process.env): string | undefined {
  const address = env.TEST_ACCOUNT_EMAIL?.trim().toLowerCase();
  return address === undefined || address === "" || !address.includes("@") ? undefined : address;
}

/** Exact, verified identity check used by every test-only privilege. */
export function isProductionTestAccount(user: {
  email?: string;
  emailVerificationTime?: number;
} | null): boolean {
  return (
    user?.emailVerificationTime !== undefined &&
    testAccountAddress() !== undefined &&
    user.email?.trim().toLowerCase() === testAccountAddress()
  );
}

/**
 * The CUJ account signs in like a customer (2026-11-30): asking for a code
 * mails a random, single-use, ten-minute, rate-limited code to its inbox
 * through the ordinary `email` provider. From 2026-11-11 it had a provider of
 * its own (`test-email`) that never mailed anything and opened only with a code
 * staff issued, while the login page still said "A new code is on its way";
 * the bots that run its journeys read its inbox, and waited for mail that was
 * never sent. Staff can still issue it a code (`functions/signInCodes.ts`),
 * under the ordinary provider, but nothing needs one. The fixed code that
 * failed CASA 1.2.1 / 1.3.x (`TEST_ACCOUNT_SIGNIN_CODE`, `TEST_OTP_EMAIL`,
 * `TEST_OTP_CODE`) stays retired.
 */
