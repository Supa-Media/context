import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createHash } from "node:crypto";
import { api, internal } from "../_generated/api";
import type { QueryCtx } from "../_generated/server";
import { setupTest, type TestConvex } from "./fixtures.helpers";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONNECTOR_REVIEW_EMAIL,
  DIRECTORY_REVIEW_EMAIL,
  GOOGLE_REVIEW_EMAIL,
  MAX_REVIEWER_PASSWORD_MISSES,
  passwordAccounts,
  REVIEWER_PASSWORD_LIFETIME_MS,
  REVIEWER_PASSWORD_MISS_WINDOW_MS,
  REVIEWER_PASSWORD_PROVIDER_ID,
  YC_REVIEW_EMAIL,
  hashReviewerPassword,
  newReviewerPassword,
} from "../functions/lib/reviewerPassword";
import { REVIEWER_EMAIL, isReservedReviewer, mayHoldGoogleConnection } from "../functions/lib/reviewerAccount";

/**
 * The review accounts' staff-set passwords: YC's, Google's OAuth
 * verification reviewer's, and the directory and App Store reviewer's
 * (`connector-review@supa.media`, for Shopify's review) (owner, 2026-11-14;
 * Google's approved 2026-11-18; Shopify's 2026-11-29;
 * `functions/lib/reviewerPassword.ts`).
 *
 * Every check in the `describe.each` below runs once per password account.
 * They are held to the controls CASA holds a code to: random, never fixed,
 * stored only as a keyed hash, expiring, replaceable, revocable,
 * guess-limited, and opening only their own account. Driven through the
 * public `auth:signIn`, so a framework bump that drops the `credentials`
 * provider fails here.
 *
 * Sabotage checked:
 *  - `passwordAccounts` set back to `[YC_REVIEW_EMAIL]` → every Google case
 *    fails (set, sign-in, expiry, lockout), and "a password opens only the
 *    account it was set for" fails too.
 *  - `CONNECTOR_REVIEW_EMAIL` dropped from `passwordAccounts` → every
 *    connector-review case fails, and "the workflow offers every password
 *    account" fails; dropped from the workflow's choices → that case fails.
 *  - `DIRECTORY_REVIEW_EMAIL` dropped from `passwordAccounts` → every
 *    directory-review case fails, and "the directory reviewers' password
 *    keeps the sample principal" fails.
 *  - The connector-review account's issued-code provider removed from
 *    `auth.ts` → "connector-review keeps its issued code beside the password"
 *    fails.
 *  - `passwordAccount` answering any address → "is set only for the review
 *    accounts" fails.
 *  - The miss limit removed → "refuses everyone after ten wrong" fails.
 *  - The expiry check removed → "expires at thirty days" fails.
 *  - The salt dropped from `hashReviewerPassword` → "hash is salted and keyed"
 *    fails.
 */

const P = REVIEWER_PASSWORD_PROVIDER_ID;

beforeEach(async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubEnv("AUTH_CODE_HASH_KEY", "");
  vi.stubEnv("SITE_URL", "https://context.invalid");
  vi.stubEnv("CONVEX_SITE_URL", "https://context.invalid");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/**
 * A new password for `email`, the way staff set it: `set` for the others; for
 * directory-review, one generated in 1Password and handed to `setFromVault`
 * (here, a fresh random one stands in for the vault's).
 */
async function set(t: TestConvex, email: string) {
  if (email !== DIRECTORY_REVIEW_EMAIL) return await t.mutation(internal.functions.reviewerPasswords.set, { email });
  const password = newReviewerPassword();
  const { expiresAt } = await t.mutation(internal.functions.reviewerPasswords.setFromVault, { email, password });
  return { email, password, expiresAt };
}

async function revoke(t: TestConvex, email: string) {
  return await t.mutation(internal.functions.reviewerPasswords.revoke, { email });
}

async function signIn(t: TestConvex, email: string, password: string) {
  return await t.action(api.auth.signIn, { provider: P, params: { email, password } });
}

async function rowsOf(t: TestConvex) {
  return await t.run((ctx) => ctx.db.query("reviewerPasswords").collect());
}

function wrongFor(password: string): string {
  let wrong = newReviewerPassword();
  while (wrong === password) wrong = newReviewerPassword();
  return wrong;
}

describe.each([YC_REVIEW_EMAIL, GOOGLE_REVIEW_EMAIL, CONNECTOR_REVIEW_EMAIL, DIRECTORY_REVIEW_EMAIL])("the %s review password", (account) => {
  test("is random, 20 characters, and signs the account in more than once", async () => {
    const t = setupTest();
    const { password, email } = await set(t, account);
    expect(email).toBe(account);
    expect(password).toMatch(/^[A-Za-z2-9]{20}$/);
    expect((await signIn(t, account, password)).tokens).toBeTruthy();
    expect((await signIn(t, ` ${account.toUpperCase()} `, password)).tokens).toBeTruthy();
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users.map((user) => user.email)).toEqual([account]);
  });

  test("is stored only as a hash", async () => {
    const t = setupTest();
    const { password } = await set(t, account);
    const rows = await rowsOf(t);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(password);
    expect(rows[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("setting another replaces it, and reuses the account", async () => {
    const t = setupTest();
    const first = await set(t, account);
    const second = await set(t, account);
    expect(second.password).not.toBe(first.password);
    expect((await signIn(t, account, first.password)).tokens).toBeNull();
    expect((await signIn(t, account, second.password)).tokens).toBeTruthy();
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toHaveLength(1);
    expect(await rowsOf(t)).toHaveLength(1);
  });

  test("revoking ends it", async () => {
    const t = setupTest();
    const { password } = await set(t, account);
    expect(await revoke(t, account)).toEqual({ revoked: 1 });
    expect((await signIn(t, account, password)).tokens).toBeNull();
  });

  test("expires at thirty days, including the boundary", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { password, expiresAt } = await set(t, account);
    expect(expiresAt - Date.now()).toBe(REVIEWER_PASSWORD_LIFETIME_MS);
    vi.setSystemTime(expiresAt - 1);
    expect((await signIn(t, account, password)).tokens).toBeTruthy();
    vi.setSystemTime(expiresAt);
    expect((await signIn(t, account, password)).tokens).toBeNull();
    expect(await rowsOf(t)).toEqual([]);
  });

  test(`refuses everyone after ${MAX_REVIEWER_PASSWORD_MISSES} wrong in an hour, then opens again`, async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { password } = await set(t, account);
    const wrong = wrongFor(password);
    for (let miss = 0; miss < MAX_REVIEWER_PASSWORD_MISSES; miss++) {
      expect((await signIn(t, account, wrong)).tokens).toBeNull();
    }
    expect((await signIn(t, account, password)).tokens).toBeNull();
    // Wrong guesses never delete it: the address is public.
    expect(await rowsOf(t)).toHaveLength(1);
    vi.setSystemTime(Date.now() + REVIEWER_PASSWORD_MISS_WINDOW_MS);
    expect((await signIn(t, account, password)).tokens).toBeTruthy();
  });

  test("opens only its own account", async () => {
    const t = setupTest();
    const { password } = await set(t, account);
    const others = [
      ...[REVIEWER_EMAIL].filter((email) => email !== account),
      "stranger@example.invalid",
      `${account}.evil.test`,
      ...passwordAccounts().filter((email) => email !== account),
    ];
    for (const email of others) {
      expect((await signIn(t, email, password)).tokens).toBeNull();
    }
    // Not through any other provider either.
    await expect(t.action(api.auth.signIn, { provider: "email", params: { email: account, code: password } })).rejects.toThrow();
  });

  test("refuses with nothing set, a malformed password, or a missing account", async () => {
    const t = setupTest();
    expect((await signIn(t, account, newReviewerPassword())).tokens).toBeNull();
    const { password } = await set(t, account);
    await expect(t.action(api.auth.signIn, { provider: P, params: { email: account } })).resolves.toMatchObject({ tokens: null });
    expect((await signIn(t, account, `${password}x`)).tokens).toBeNull();
    await t.run(async (ctx) => {
      for (const user of await ctx.db.query("users").collect()) await ctx.db.delete(user._id);
    });
    expect((await signIn(t, account, password)).tokens).toBeNull();
  });
});

describe("is set only for the review accounts", () => {
  test("a customer, and an address that only looks like one, are refused, to set or revoke", async () => {
    const t = setupTest();
    for (const email of ["customer@example.invalid", `${CONNECTOR_REVIEW_EMAIL}.evil.test`, `${DIRECTORY_REVIEW_EMAIL}.evil.test`, "Directory-Review@supa.media.evil.test"]) {
      await expect(t.mutation(internal.functions.reviewerPasswords.set, { email })).rejects.toThrow(/only for the review accounts/);
      await expect(t.mutation(internal.functions.reviewerPasswords.revoke, { email })).rejects.toThrow(/only for the review accounts/);
    }
  });
});

describe("a password opens only the account it was set for", () => {
  test("each opens its own account, and never the other's", async () => {
    const t = setupTest();
    const yc = await set(t, YC_REVIEW_EMAIL);
    const google = await set(t, GOOGLE_REVIEW_EMAIL);
    expect((await signIn(t, GOOGLE_REVIEW_EMAIL, yc.password)).tokens).toBeNull();
    expect((await signIn(t, YC_REVIEW_EMAIL, google.password)).tokens).toBeNull();
    expect((await signIn(t, YC_REVIEW_EMAIL, yc.password)).tokens).toBeTruthy();
    expect((await signIn(t, GOOGLE_REVIEW_EMAIL, google.password)).tokens).toBeTruthy();
  });

  test("revoking Google's leaves YC's working", async () => {
    const t = setupTest();
    const yc = await set(t, YC_REVIEW_EMAIL);
    const google = await set(t, GOOGLE_REVIEW_EMAIL);
    expect(await revoke(t, GOOGLE_REVIEW_EMAIL)).toEqual({ revoked: 1 });
    expect((await signIn(t, GOOGLE_REVIEW_EMAIL, google.password)).tokens).toBeNull();
    expect((await signIn(t, YC_REVIEW_EMAIL, yc.password)).tokens).toBeTruthy();
  });

  test("Google's lockout leaves YC's working", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const yc = await set(t, YC_REVIEW_EMAIL);
    const google = await set(t, GOOGLE_REVIEW_EMAIL);
    const wrong = wrongFor(google.password);
    for (let miss = 0; miss < MAX_REVIEWER_PASSWORD_MISSES; miss++) {
      expect((await signIn(t, GOOGLE_REVIEW_EMAIL, wrong)).tokens).toBeNull();
    }
    expect((await signIn(t, GOOGLE_REVIEW_EMAIL, google.password)).tokens).toBeNull();
    expect((await signIn(t, YC_REVIEW_EMAIL, yc.password)).tokens).toBeTruthy();
  });
});

describe("the hash is salted and keyed", () => {
  test("two sets of the same account draw different salts", async () => {
    const t = setupTest();
    await set(t, GOOGLE_REVIEW_EMAIL);
    const [first] = await rowsOf(t);
    await set(t, GOOGLE_REVIEW_EMAIL);
    const [second] = await rowsOf(t);
    expect(first!.salt).not.toBe(second!.salt);
    expect(first!.hash).not.toBe(second!.hash);
  });

  test("both accounts' rows draw different salts", async () => {
    const t = setupTest();
    await set(t, YC_REVIEW_EMAIL);
    await set(t, GOOGLE_REVIEW_EMAIL);
    const rows = await rowsOf(t);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.salt).not.toBe(rows[1]!.salt);
  });

  for (const account of [YC_REVIEW_EMAIL, GOOGLE_REVIEW_EMAIL]) {
    test(`${account}'s hash is an HMAC under the key, not a plain digest`, async () => {
      const t = setupTest();
      const { password } = await set(t, account);
      const [row] = await rowsOf(t);
      const plain = createHash("sha256").update(`${account}:${row!.salt}:${password}`).digest("hex");
      expect(row!.hash).not.toBe(plain);
      expect(row!.hash).toBe(await hashReviewerPassword(account, row!.salt, password));
    });

    test(`${account}'s hash changes when the key does`, async () => {
      const t = setupTest();
      const { password } = await set(t, account);
      const [row] = await rowsOf(t);
      vi.stubEnv("AUTH_CODE_HASH_KEY", "other-key");
      expect(await hashReviewerPassword(account, row!.salt, password)).not.toBe(row!.hash);
    });
  }

  test("no row holds a plaintext password", async () => {
    const t = setupTest();
    const yc = await set(t, YC_REVIEW_EMAIL);
    const google = await set(t, GOOGLE_REVIEW_EMAIL);
    const dump = JSON.stringify(await rowsOf(t));
    expect(dump).not.toContain(yc.password);
    expect(dump).not.toContain(google.password);
  });
});

describe("the Google review account's reach", () => {
  test("google-review stays in its own workspace and may hold a Google connection; YC's may not", async () => {
    const t = setupTest();
    await set(t, GOOGLE_REVIEW_EMAIL);
    await set(t, YC_REVIEW_EMAIL);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    const idOf = (email: string) => users.find((user) => user.email === email)!._id;
    const reach = await t.run(async (ctx) => {
      const ask = (email: string) => {
        const userId = idOf(email);
        return Promise.all([isReservedReviewer(ctx as QueryCtx, userId), mayHoldGoogleConnection(ctx as QueryCtx, userId)]);
      };
      return { google: await ask(GOOGLE_REVIEW_EMAIL), yc: await ask(YC_REVIEW_EMAIL) };
    });
    expect(reach.google).toEqual([true, true]);
    expect(reach.yc).toEqual([true, false]);
  });
});

describe("the directory and App Store reviewer's password", () => {
  test("is the same account Apple's reviewer signs in to", () => {
    expect(CONNECTOR_REVIEW_EMAIL).toBe(REVIEWER_EMAIL);
    expect(passwordAccounts()).toContain(REVIEWER_EMAIL);
  });

  test("connector-review keeps its issued code beside the password, and stays in its own workspace", async () => {
    const t = setupTest();
    await set(t, CONNECTOR_REVIEW_EMAIL);
    const auth = readFileSync(join(__dirname, "../auth.ts"), "utf8");
    expect(auth).toMatch(/\.\.\.reviewerTestEmail\(\)/);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    const userId = users.find((user) => user.email === CONNECTOR_REVIEW_EMAIL)!._id;
    const reach = await t.run(async (ctx) => [await isReservedReviewer(ctx as QueryCtx, userId), await mayHoldGoogleConnection(ctx as QueryCtx, userId)]);
    expect(reach).toEqual([true, false]);
  });

  test("the workflow offers every password account, and only those", () => {
    const workflow = readFileSync(join(__dirname, "../../../.github/workflows/set-reviewer-password.yml"), "utf8");
    const account = workflow.slice(workflow.indexOf("      account:"), workflow.indexOf("      action:"));
    const options = [...account.matchAll(/^ {10}- (\S+)$/gm)].map((match) => match[1]);
    expect(options.sort()).toEqual([...passwordAccounts()].sort());
  });
});

describe("the ChatGPT and Claude directory reviewers' password", () => {
  test("the directory reviewers' password keeps the sample principal held to its own workspace, without Google", async () => {
    expect(passwordAccounts()).toContain(DIRECTORY_REVIEW_EMAIL);
    const t = setupTest();
    await set(t, DIRECTORY_REVIEW_EMAIL);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    const userId = users.find((user) => user.email === DIRECTORY_REVIEW_EMAIL)!._id;
    const reach = await t.run(async (ctx) => [await isReservedReviewer(ctx as QueryCtx, userId), await mayHoldGoogleConnection(ctx as QueryCtx, userId)]);
    expect(reach).toEqual([true, false]);
    // The connector-only proof exception stays anchored to the issued-code provider's account (#2983).
    const auth = readFileSync(join(__dirname, "../auth.ts"), "utf8");
    expect(auth).toMatch(/\.\.\.directoryReviewTestEmail\(\)/);
  });
});

// Billy's conditions (2026-11-30): the directory reviewers' password never goes into mail, a log, an
// artifact or the repository, in any form, not even sealed. It is generated in 1Password and only read
// from there. Sabotage: drop the refusal from `mailToTeam` or `set` and the first case fails; let
// `setFromVault` answer with the password and the second fails; have the workflow echo, seal or upload
// anything, or call `set` for directory-review, and the third fails.
describe("the directory reviewers' password never leaves 1Password", () => {
  test("mailToTeam and set refuse directory-review and set nothing, while they still serve the others", async () => {
    vi.stubEnv("SIGNUP_ALERTS_EMAIL", "team@example.invalid");
    const t = setupTest();
    await expect(t.action(internal.functions.reviewerPasswords.mailToTeam, { email: DIRECTORY_REVIEW_EMAIL })).rejects.toThrow(/never mailed/);
    await expect(t.mutation(internal.functions.reviewerPasswords.set, { email: DIRECTORY_REVIEW_EMAIL })).rejects.toThrow(/kept in 1Password/);
    expect(await rowsOf(t)).toEqual([]);
    await expect(t.action(internal.functions.reviewerPasswords.mailToTeam, { email: YC_REVIEW_EMAIL })).resolves.toMatchObject({ mailed: true });
  });

  test("setFromVault answers only with the expiry, takes only directory-review, and only a 20-character password", async () => {
    const t = setupTest();
    const password = newReviewerPassword();
    const answer = await t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: DIRECTORY_REVIEW_EMAIL, password });
    expect(Object.keys(answer)).toEqual(["expiresAt"]);
    expect(JSON.stringify(answer)).not.toContain(password);
    expect((await signIn(t, DIRECTORY_REVIEW_EMAIL, password)).tokens).toBeTruthy();
    for (const email of [YC_REVIEW_EMAIL, GOOGLE_REVIEW_EMAIL, CONNECTOR_REVIEW_EMAIL, "someone@example.com"]) {
      await expect(t.mutation(internal.functions.reviewerPasswords.setFromVault, { email, password })).rejects.toThrow(/only directory-review/);
    }
    for (const bad of ["short", `${password}x`, "abc def ghi jkl mnop", ""]) {
      await expect(t.mutation(internal.functions.reviewerPasswords.setFromVault, { email: DIRECTORY_REVIEW_EMAIL, password: bad })).rejects.toThrow(/20 letters and digits/);
    }
    expect((await signIn(t, DIRECTORY_REVIEW_EMAIL, password)).tokens).toBeTruthy();
  });

  test("the workflow reads directory-review's password from 1Password and prints only its expiry", () => {
    // The workflow's commands, without its comments.
    const workflow = readFileSync(join(__dirname, "../../../.github/workflows/set-reviewer-password.yml"), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    // No sealing, no key input, no upload: nothing derived from the password has anywhere to go.
    expect(workflow).not.toMatch(/public_key|PUBLIC_KEY|seal|upload-artifact|GITHUB_STEP_SUMMARY|GITHUB_OUTPUT|GITHUB_ENV|set -x|add-mask/);
    const vault = workflow.slice(workflow.indexOf("- name: Set directory-review's, tex-live's or tex-live-inviter's password from 1Password"), workflow.indexOf("- name: Set or revoke"));
    expect(vault).toContain(
      "if: (inputs.account == 'directory-review@supa.media' || inputs.account == 'tex-live@context.invalid' || inputs.account == 'tex-live-inviter@context.invalid') && inputs.action == 'set'",
    );
    expect(vault).toContain("OP_SERVICE_ACCOUNT_TOKEN: ${{ secrets.OP_SERVICE_ACCOUNT_TOKEN }}");
    expect(vault).toMatch(/password=\$\(op read "op:\/\/Context\/[a-z0-9]{26}\/password"\)/);
    expect(vault).toMatch(/answer=\$\(npx convex run functions\/reviewerPasswords:setFromVault "\$args" 2>\/dev\/null\)/);
    // The only lines that print: the expiry, read from an answer that holds nothing else.
    const printing = vault.split("\n").filter((line) => /echo|printf|cat |tee /.test(line));
    expect(printing).toHaveLength(1);
    expect(printing[0]).toMatch(/echo "Set from 1Password; expires \$\(echo "\$answer" \| jq -r '\.expiresAt \/ 1000 \| todate'\)"/);
    // The other accounts' step never holds the 1Password token, and never sets directory-review.
    const others = workflow.slice(workflow.indexOf("- name: Set or revoke"));
    expect(others).not.toContain("OP_SERVICE_ACCOUNT_TOKEN");
    expect(others).toMatch(/elif \[ "\$ACCOUNT" = "directory-review@supa\.media" \]; then\s+echo "::error::[^"]*1Password[^"]*"\s+exit 1/);
  });
});
