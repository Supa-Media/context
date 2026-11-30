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
 * The CUJ account's provider. Registered when the address is set, and it opens only with a code
 * staff issue for it (`functions/signInCodes.ts`): random, single-use,
 * expiring, attempt-limited. Until 2026-11-11 it took a fixed code from
 * `TEST_ACCOUNT_SIGNIN_CODE` (and before that `TEST_OTP_EMAIL` /
 * `TEST_OTP_CODE` through the auth patch); nothing reads those now, because a
 * code that works every time fails CASA 1.2.1 / 1.3.x.
 */
export function testAccountEmail(env: Env = process.env): Array<{ email: string; id: string }> {
  const email = testAccountAddress(env);
  return email === undefined ? [] : [{ email, id: "test-email" }];
}
