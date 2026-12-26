/**
 * One storage key for all of a preview's seeded buckets.
 *
 * Cloudflare allows 500 account API tokens per account. Provisioning mints one
 * per workspace, a preview seeds eight, and every preview's buckets are in one
 * Workers account, so 37 previews held about 296 of them on 2026-12-24, when
 * Cloudflare began refusing preview after preview at this step (SUPA-225).
 *
 * So the preview seed makes the buckets of every workspace that has none yet,
 * mints one key naming exactly those buckets, and keeps it as a sealed
 * integration secret. `provisionManagedStorage` then binds each of them to it.
 * It is made in one step before anything provisions, so no two runs ever edit
 * one key's policy. A workspace made on the preview later is not named by the
 * key and gets one of its own, as everywhere else.
 *
 * **Preview only, asked here twice**: making the key and using it each ask
 * `isIsolatedPreview`, so a deployment holding the secret by mistake still
 * mints one key per workspace. Production's and staging's buckets are each
 * behind a key of their own, and that is a boundary between customers. A
 * preview's workspaces are fictional and its own code holds the token that
 * mints keys, so sharing one there gives nothing away.
 *
 * The name, `Context — pr<N>-ctx-shared`, is one that a preview's teardown
 * already revokes (`packages/sandbox/src/teardown.mjs` `previewTokenOf`), and
 * is not any bucket's name, so erasing one workspace never revokes it
 * (`revokeBucketToken`).
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import {
  CloudflareApiError,
  createR2Bucket,
  createScopedToken,
  deriveS3SecretAccessKey,
  type ProvisionStage,
  resolvePermissionGroupId,
  revokeApiToken,
  scopedTokenName,
} from "../cloudflare";
import { MANAGED_BUCKET_PREFIX } from "../managedStorage";
import { isIsolatedPreview, previewResourcePrefix } from "../previewDeployment";
import { R2_BUCKET_WRITE_PERMISSION_GROUP } from "./constants";
import { refusalDetail } from "./refusal";

/** Where the key is kept, sealed, beside the token that minted it. */
export const PREVIEW_SHARED_KEY_SECRET = "PREVIEW_R2_SHARED_KEY";

/** The token's id, the S3 secret derived from its value (never the value), and the buckets it opens. */
export interface PreviewSharedKey {
  accessKeyId: string;
  secretAccessKey: string;
  buckets: string[];
}

/** What the seed is told, for its log: closed words, Cloudflare's own numbers, and what it said, which the seed scrubs. */
export type SharedKeyOutcome =
  | { outcome: "made" | "kept" | "not_needed" | "not_configured" }
  | { outcome: "refused"; stage: ProvisionStage; errorCode: string; status?: number; codes: number[]; said?: string };

/** Cloudflare's numeric error codes, out of a detail written as `<code> <message>; …`. The messages stay behind. */
function numbersIn(detail: string): number[] {
  return [...detail.matchAll(/(?:^|; )(\d{3,6})(?= |;|$)/g)].map((match) => Number(match[1]));
}

function parseSharedKey(text: string | null): PreviewSharedKey | null {
  if (text === null) return null;
  try {
    const key = JSON.parse(text) as Partial<PreviewSharedKey>;
    if (typeof key.accessKeyId !== "string" || typeof key.secretAccessKey !== "string" || !Array.isArray(key.buckets)) return null;
    return { accessKeyId: key.accessKeyId, secretAccessKey: key.secretAccessKey, buckets: key.buckets };
  } catch {
    return null;
  }
}

/** The preview's shared key when it opens `bucket`; null on any other deployment, and for any other bucket. */
export async function previewSharedKeyFor(
  ctx: Pick<ActionCtx, "runAction">,
  bucket: string,
): Promise<{ accessKeyId: string; secretAccessKey: string } | null> {
  if (!isIsolatedPreview()) return null;
  const key = await readSharedKey(ctx);
  if (key === null || !key.buckets.includes(bucket)) return null;
  return { accessKeyId: key.accessKeyId, secretAccessKey: key.secretAccessKey };
}

async function readSharedKey(ctx: Pick<ActionCtx, "runAction">): Promise<PreviewSharedKey | null> {
  const text: string | null = await ctx.runAction(internal.functions.admin.readIntegrationSecret, {
    name: PREVIEW_SHARED_KEY_SECRET,
  });
  return parseSharedKey(text);
}

/**
 * Make the preview's shared key for `buckets`, creating each bucket first (one
 * already there is this preview's own and is adopted, as provisioning does).
 * Kept as it is when it already opens them all, so a redeploy mints nothing.
 * `store` seals it; if that fails the token is taken back, since nothing else
 * would ever know its id.
 */
export async function makePreviewSharedKey(
  ctx: Pick<ActionCtx, "runAction">,
  options: {
    apiToken: string;
    accountId: string | null;
    buckets: string[];
    store: (value: string) => Promise<unknown>;
  },
): Promise<SharedKeyOutcome> {
  if (!isIsolatedPreview()) throw new Error("A shared storage key is made only on a preview deployment.");
  const { apiToken, accountId, buckets } = options;
  if (buckets.length === 0) return { outcome: "not_needed" };
  if (accountId === null) return { outcome: "not_configured" };
  const standing = await readSharedKey(ctx);
  if (standing !== null && buckets.every((bucket) => standing.buckets.includes(bucket))) return { outcome: "kept" };

  let stage: ProvisionStage = "resolve-permission-group";
  try {
    const permissionGroupId = await resolvePermissionGroupId({ apiToken, accountId, name: R2_BUCKET_WRITE_PERMISSION_GROUP });
    stage = "create-bucket";
    for (const bucket of buckets) {
      await createR2Bucket({ apiToken, accountId, bucket, jurisdiction: "default" }).catch((error: unknown) => {
        if (!(error instanceof CloudflareApiError) || error.errorCode !== "BUCKET_NAME_TAKEN") throw error;
      });
    }
    stage = "mint-token";
    const minted = await createScopedToken({
      apiToken,
      accountId,
      buckets,
      jurisdiction: "default",
      permissionGroupId,
      name: scopedTokenName(`${previewResourcePrefix()}${MANAGED_BUCKET_PREFIX}shared`),
    });
    stage = "store-binding";
    try {
      const key: PreviewSharedKey = {
        accessKeyId: minted.id,
        secretAccessKey: await deriveS3SecretAccessKey(minted.value),
        buckets,
      };
      await options.store(JSON.stringify(key));
    } catch (error) {
      await revokeApiToken({ apiToken, accountId, tokenId: minted.id });
      throw error;
    }
    return { outcome: "made" };
  } catch (error) {
    if (!(error instanceof CloudflareApiError)) throw error;
    return { outcome: "refused", stage, errorCode: error.errorCode, status: error.status, codes: numbersIn(error.detail), said: refusalDetail(error) };
  }
}
