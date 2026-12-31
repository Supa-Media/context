import { describe, expect, test } from "vitest";
import {
  bucketNameProblem,
  bucketResourceSelector,
  classifyCloudflareFailure,
  deriveS3SecretAccessKey,
  isPlausibleAccountId,
  r2Endpoint,
  residueAfterFailure,
  stripCredentialFields,
} from "../functions/lib/cloudflare";
import { errorCode } from "./fixtures.helpers";

/** Obviously fake: this repository is public. */
const FAKE_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
const MINTED_TOKEN_VALUE = "fake-minted-r2-token-value-not-a-real-one";
const MINTED_TOKEN_ID = "fake0token0id0000000000000000000";
const BUCKET = "atlas-context";

describe("the pieces of the Cloudflare API this flow needs", () => {
  /**
   * The derivation is the one place a silent mistake produces a credential
   * that looks fine and signs nothing, so it is checked against a published
   * SHA-256 vector rather than against another call to itself.
   */
  test("the S3 secret is the lowercase hex SHA-256 of the token value", async () => {
    expect(await deriveS3SecretAccessKey("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(await deriveS3SecretAccessKey("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(await deriveS3SecretAccessKey("abc")).toMatch(/^[0-9a-f]{64}$/);
  });

  test("the endpoint carries the account id and the jurisdiction", () => {
    expect(r2Endpoint(FAKE_ACCOUNT_ID)).toBe(
      `https://${FAKE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    );
    expect(r2Endpoint(FAKE_ACCOUNT_ID, "eu")).toBe(
      `https://${FAKE_ACCOUNT_ID}.eu.r2.cloudflarestorage.com`,
    );
    expect(r2Endpoint(FAKE_ACCOUNT_ID, "fedramp")).toContain(".fedramp.");
    // The bucket is never in the host: R2's S3 endpoint is path-style.
    expect(r2Endpoint(FAKE_ACCOUNT_ID)).not.toContain(BUCKET);
  });

  /**
   * Getting this wrong in the lenient direction mints a key over *every* bucket
   * in the customer's account, which is the difference between holding a key to
   * their notes and holding a key to their storage.
   */
  test("the resource selector names exactly one bucket", () => {
    expect(bucketResourceSelector(FAKE_ACCOUNT_ID, "default", BUCKET)).toBe(
      `com.cloudflare.edge.r2.bucket.${FAKE_ACCOUNT_ID}_default_${BUCKET}`,
    );
    expect(bucketResourceSelector(FAKE_ACCOUNT_ID, "eu", BUCKET)).toContain("_eu_");
  });

  test("bucket names are checked against R2's rules, at the stricter end", () => {
    expect(bucketNameProblem(BUCKET)).toBeNull();
    expect(bucketNameProblem("abc")).toBeNull();
    expect(bucketNameProblem("ab")).toMatch(/3 and 63/);
    expect(bucketNameProblem("a".repeat(64))).toMatch(/3 and 63/);
    expect(bucketNameProblem("a".repeat(63))).toBeNull();
    expect(bucketNameProblem("Atlas")).toMatch(/lowercase/);
    expect(bucketNameProblem("atlas_context")).toMatch(/lowercase/);
    expect(bucketNameProblem("-atlas")).toMatch(/start and end/);
    expect(bucketNameProblem("atlas-")).toMatch(/start and end/);
    expect(bucketNameProblem("atlas/context")).not.toBeNull();
  });

  test("account ids are 32 hex characters", () => {
    expect(isPlausibleAccountId(FAKE_ACCOUNT_ID)).toBe(true);
    expect(isPlausibleAccountId(FAKE_ACCOUNT_ID.toUpperCase())).toBe(false);
    expect(isPlausibleAccountId("not-an-account-id")).toBe(false);
    expect(isPlausibleAccountId(`${FAKE_ACCOUNT_ID}0`)).toBe(false);
  });

  /**
   * 10042 is checked before the status because it arrives as a 403, which is
   * otherwise indistinguishable from "this token may not do that" — two
   * failures whose fixes have nothing in common.
   */
  test("10042 is its own state, with its own message", () => {
    const failure = classifyCloudflareFailure({
      status: 403,
      errors: [{ code: 10042, message: "Please enable R2 through the Cloudflare Dashboard." }],
    });
    expect(failure.errorCode).toBe("R2_NOT_ENTITLED");
    // The three things the message has to say: what to do, that it is free,
    // and whose requirement the card is.
    expect(failure.message).toMatch(/R2 checkout/i);
    expect(failure.message).toMatch(/free/i);
    expect(failure.message).toMatch(/Cloudflare's requirement/i);
    expect(failure.message).not.toMatch(/error/i);
  });

  test("the other failures each land on their own code", () => {
    expect(
      classifyCloudflareFailure({
        status: 409,
        errors: [{ code: 10073, message: "The bucket you tried to create already exists" }],
      }).errorCode,
    ).toBe("BUCKET_NAME_TAKEN");
    expect(
      classifyCloudflareFailure({ status: 400, errors: [{ code: 10073, message: "" }] })
        .errorCode,
    ).toBe("BUCKET_NAME_TAKEN");
    expect(classifyCloudflareFailure({ status: 401, errors: [] }).errorCode).toBe(
      "CREDENTIAL_REJECTED",
    );
    expect(
      classifyCloudflareFailure({
        status: 400,
        errors: [{ code: 10000, message: "Authentication error" }],
      }).errorCode,
    ).toBe("CREDENTIAL_REJECTED");
    expect(classifyCloudflareFailure({ status: 403, errors: [] }).errorCode).toBe(
      "INSUFFICIENT_PERMISSIONS",
    );
    expect(classifyCloudflareFailure({ status: 503, errors: [] }).errorCode).toBe(
      "CLOUDFLARE_UNAVAILABLE",
    );
    expect(classifyCloudflareFailure({ status: 418, errors: [] }).errorCode).toBe(
      "PROVISION_FAILED",
    );
  });

  /**
   * THE SENTENCE THAT CAUSED THE BUG.
   *
   * "Nothing was changed; try again shortly" was emitted for every 5xx and
   * every dead socket, including the ones that happen after a bucket has been
   * created — and it is precisely the instruction that walks somebody into
   * `BUCKET_NAME_TAKEN` on a bucket we made for them. The classifier cannot
   * know what was changed, so it may not say.
   */
  test("the classifier never claims what was or was not changed", () => {
    for (const status of [401, 403, 409, 418, 500, 503]) {
      const failure = classifyCloudflareFailure({ status, errors: [] });
      expect(failure.message).not.toMatch(/nothing was (changed|created)/i);
    }
  });

  /**
   * What is in the customer's account after a failure, which is the only
   * question the message has to answer correctly.
   */
  test("the residue of a failure follows the stage it failed at", () => {
    // Before the bucket call, nothing exists whatever went wrong.
    expect(residueAfterFailure("resolve-permission-group", "CREDENTIAL_REJECTED")).toBe(
      "nothing",
    );
    expect(residueAfterFailure("resolve-permission-group", "CLOUDFLARE_UNAVAILABLE")).toBe(
      "nothing",
    );
    // A classified refusal of the create is Cloudflare saying it made nothing…
    expect(residueAfterFailure("create-bucket", "R2_NOT_ENTITLED")).toBe("nothing");
    expect(residueAfterFailure("create-bucket", "BUCKET_NAME_TAKEN")).toBe("nothing");
    // …but an answer we never got leaves the question genuinely open.
    expect(residueAfterFailure("create-bucket", "CLOUDFLARE_UNAVAILABLE")).toBe(
      "possible-bucket",
    );
    // Past the create, the bucket is there no matter what failed next.
    expect(residueAfterFailure("mint-token", "INSUFFICIENT_PERMISSIONS")).toBe("bucket");
    expect(residueAfterFailure("mint-token", "CLOUDFLARE_UNAVAILABLE")).toBe("bucket");
    // And past the mint there is a credential too, unless we took it back.
    expect(residueAfterFailure("store-binding", "PROVISION_FAILED")).toBe(
      "bucket-and-token",
    );
    expect(residueAfterFailure("store-binding", "PROVISION_FAILED", true)).toBe("bucket");
  });

  /**
   * The mint call is the one endpoint whose *body* carries a live credential,
   * and the raw-body fallback runs before the caller knows that value exists —
   * so it could not be redacted by the caller's secret list even in principle.
   */
  test("a raw provider body loses anything shaped like a credential", () => {
    const raw = JSON.stringify({
      success: true,
      result: { id: MINTED_TOKEN_ID, value: MINTED_TOKEN_VALUE },
    });
    const stripped = stripCredentialFields(raw);
    expect(stripped).not.toContain(MINTED_TOKEN_VALUE);
    expect(stripped).toContain("[redacted]");
    // The id is not a credential and is useful when reading a failure.
    expect(stripped).toContain(MINTED_TOKEN_ID);
    expect(stripCredentialFields('{"secret":"s3kr1t","note":"hello"}')).toContain("hello");
    expect(stripCredentialFields('{"secret":"s3kr1t"}')).not.toContain("s3kr1t");
  });

  /**
   * A 403 that is really a billing state must not be reported as a permissions
   * problem, whichever order the errors arrive in.
   */
  test("an entitlement failure wins over a permissions failure", () => {
    expect(
      classifyCloudflareFailure({
        status: 403,
        errors: [
          { code: 9109, message: "Unauthorized to access requested resource" },
          { code: 10042, message: "NotEntitled" },
        ],
      }).errorCode,
    ).toBe("R2_NOT_ENTITLED");
  });
});

/* -------------------------------------------------------------------------- */
/*                               the whole flow                               */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/*                        the property this feature is                        */
/* -------------------------------------------------------------------------- */

