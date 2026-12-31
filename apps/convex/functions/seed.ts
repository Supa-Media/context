/**
 * The seed of a per-branch preview deployment (`docs/decisions/testing/preview-environments.md`).
 *
 * Run as `convex deploy --preview-run functions/seed:preview`. It makes the persona fixtures
 * (`lib/personaSeed.ts`, the same rows the staging seed makes), a few folders in one shared workspace, and the
 * phone link the post-deploy smoke test texts from. Nothing here writes a note body: bodies live in the
 * workspace's object, so `packages/sandbox/src/seed.mjs` writes them after the deploy. Nothing here is a secret,
 * and nothing is a real phone number.
 */
import { newPhoneAccount } from "./phoneSignIn";
import { ConvexError, v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./lib/rowWatch/mutations";
import { isIsolatedPreview } from "./lib/previewDeployment";
import { seedPersonaWorkspaces } from "./lib/personaSeed";
import { insertFolder } from "./lib/nodes/standFolders";
import { claimName, findName } from "./lib/nameClaims";
import { seedIngestionSettings } from "./lib/ingestionStore";
import { keyIfBornEmpty } from "./lib/noteIds/born";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { AdminActor } from "./lib/admin";
import { setSecretHandler } from "./lib/adminFns/secrets";
import { makePreviewSharedKey, PREVIEW_SHARED_KEY_SECRET, type SharedKeyOutcome } from "./lib/managedProvisioningFns/previewSharedKey";
import { MANAGED_R2_API_TOKEN_SECRET, managedAccountId, managedBucketName } from "./lib/managedStorage";

/**
 * The personal workspace each texting persona answers from. `beta` is a reserved name, so its slug is `beta-preview`;
 * `alpha` and `delta` are the fixtures in `FIXTURES`. A texted link needs a personal workspace (`NO_PERSONAL_WORKSPACE`).
 */
const PREVIEW_PERSONAL = [
  { persona: "beta", slug: "beta-preview", name: "Beta Chen" },
  { persona: "gamma", slug: "gamma", name: "Gamma Ellis" },
] as const;

/** The simulator's numbers (Tex's `worker/simulator.ts`): +1 212 555 01XX, never a real line. */
export const PREVIEW_PHONES = {
  alpha: "+12125550101",
  beta: "+12125550102",
  gamma: "+12125550103",
} as const;

/** A fictional number nobody texts from: the preview's one test user, made with it. */
const PREVIEW_TEST_USER_PHONE = "+12125550190";

/** Folders made in the shared team workspace, outermost first, so each parent exists before its child. */
const PREVIEW_FOLDERS = ["projects", "projects/launch"] as const;
/** The shared team workspace the folders go in. */
const FOLDER_WORKSPACE_SLUG = "lumio";

export const preview = internalMutation({
  args: {},
  returns: v.object({
    workspaces: v.array(v.object({ slug: v.string(), workspaceId: v.id("workspaces"), owner: v.string() })),
    phones: v.object({ alpha: v.string(), beta: v.string(), gamma: v.string() }),
    groupChat: v.null(),
  }),
  handler: async (ctx) => {
    if (!isIsolatedPreview()) throw new Error("seed:preview runs only on a preview deployment.");
    const now = Date.now();

    const { workspaces } = await seedPersonaWorkspaces(ctx, {});

    // Folders in the shared team workspace. A folder that already exists (live, not gone) is left as it is.
    const team = workspaces.find(w => w.slug === FOLDER_WORKSPACE_SLUG);
    if (!team) throw new Error(`Preview seed: the ${FOLDER_WORKSPACE_SLUG} fixture is missing.`);
    for (const path of PREVIEW_FOLDERS) {
      const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null;
      const parent = parentPath === null ? null : await liveFolder(ctx, team.workspaceId, parentPath);
      if (parentPath !== null && parent === null) throw new Error(`Preview seed: parent folder ${parentPath} is missing.`);
      if (await liveFolder(ctx, team.workspaceId, path) === null) {
        await insertFolder(ctx, team.workspaceId, path, parent?._id, now);
      }
    }

    // Phone links: each persona's number on its own account, as a number proven by text is linked. Each persona here
    // has a personal workspace above, which the product requires before it links a number.
    const alpha = await userByEmail(ctx, "alpha");
    await linkPhone(ctx, alpha, PREVIEW_PHONES.alpha, now);
    const allWorkspaces = workspaces.map(w => ({ slug: w.slug, workspaceId: w.workspaceId, owner: w.owner }));
    for (const { persona, slug, name } of PREVIEW_PERSONAL) {
      const userId = await userByEmail(ctx, persona);
      const workspaceId = await personalWorkspace(ctx, { userId, slug, name, now });
      allWorkspaces.push({ slug, workspaceId, owner: persona });
      await linkPhone(ctx, userId, PREVIEW_PHONES[persona], now);
    }

    // A test user, as the staging sign-up scripts left on production (Dev, 2026-12-07): made by the product's own
    // path, with a fictional number, so it is one (`lib/testAccounts.ts`) and the console's "Test users" filter has someone to show.
    const tester = await ctx.db.query("users").withIndex("by_phone", (q) => q.eq("phone", PREVIEW_TEST_USER_PHONE)).first();
    if (tester === null) {
      const userId = await newPhoneAccount(ctx, PREVIEW_TEST_USER_PHONE, { adConversions: false });
      await ctx.db.patch(userId, { name: "Signup Test" });
    }

    return {
      workspaces: allWorkspaces,
      phones: { ...PREVIEW_PHONES },
      // A group chat is born from the first text its members send Tex, which carries the carrier's group id.
      // Nothing here can make that row without faking it, so the smoke script creates the chat by texting.
      groupChat: null,
    };
  },
});

async function liveFolder(ctx: MutationCtx, workspaceId: Id<"workspaces">, path: string): Promise<Doc<"nodes"> | null> {
  const rows = await ctx.db
    .query("nodes")
    .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", path))
    .collect();
  return rows.find((row) => row.kind === "folder" && row.goneAt === undefined) ?? null;
}

async function userByEmail(ctx: Pick<QueryCtx, "db">, persona: string): Promise<Id<"users">> {
  const user = await ctx.db.query("users").withIndex("by_email", q => q.eq("email", `${persona}@supa.media`)).unique();
  if (user === null) throw new Error(`Preview seed: ${persona}'s account is missing.`);
  return user._id;
}

/** A persona's personal workspace, made once: found by its name claim, created with its owner membership if absent. */
async function personalWorkspace(
  ctx: MutationCtx,
  { userId, slug, name, now }: { userId: Id<"users">; slug: string; name: string; now: number },
): Promise<Id<"workspaces">> {
  const claim = await findName(ctx, slug);
  if (claim?.workspaceId) {
    const workspace = await ctx.db.get(claim.workspaceId);
    if (!workspace || workspace.createdBy !== userId || workspace.kind !== "personal") {
      throw new Error(`Preview seed: the name ${slug} is held by another workspace; nothing was changed.`);
    }
    return workspace._id;
  }
  const workspaceId = await ctx.db.insert("workspaces", {
    slug, displayName: name, createdBy: userId, kind: "personal", structureTemplate: "para", createdAt: now, updatedAt: now,
  });
  await claimName(ctx, slug, userId, { kind: "workspace", workspaceId });
  await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "owner", joinedAt: now });
  await seedIngestionSettings(ctx, { workspaceId, ownerUserId: userId, now });
  await keyIfBornEmpty(ctx, workspaceId);
  return workspaceId;
}

async function linkPhone(ctx: MutationCtx, userId: Id<"users">, phone: string, now: number): Promise<void> {
  const existing = await ctx.db.query("phoneLinks").withIndex("by_phone", (q) => q.eq("phone", phone)).collect();
  if (existing.some((row) => row.userId === userId)) return;
  if (existing.length > 0) {
    throw new ConvexError({ code: "PHONE_HELD", message: "Preview seed: a fixture number is already linked to another account." });
  }
  // The same row `textLinks.consumeLinkCode` and `textSetup` write for a number proven by text.
  await ctx.db.insert("phoneLinks", { userId, phone, linkedAt: now, via: "text" });
}

/** How many workspaces one shared key may name: the seed makes eight, and a tester's few more. */
const SHARED_KEY_BUCKETS_MAX = 40;

/**
 * What storing a preview's storage token needs: the alpha persona's account, the actor it is stored under, and the
 * bucket of every workspace that has no storage yet, which the preview's one shared key is to open. Preview only.
 */
export const previewSeedActor = internalQuery({
  args: {},
  returns: v.object({ userId: v.id("users"), unboundBuckets: v.array(v.string()) }),
  handler: async (ctx) => {
    if (!isIsolatedPreview()) throw new Error("seed:previewSeedActor runs only on a preview deployment.");
    const unboundBuckets: string[] = [];
    for (const workspace of await ctx.db.query("workspaces").take(200)) {
      if (unboundBuckets.length >= SHARED_KEY_BUCKETS_MAX) break;
      const binding = await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id)).unique();
      if (binding === null) unboundBuckets.push(managedBucketName(workspace._id));
    }
    return { userId: await userByEmail(ctx, "alpha"), unboundBuckets };
  },
});

/**
 * Stores the preview environment's Cloudflare token as the deployment's `MANAGED_R2_API_TOKEN` integration secret,
 * so a preview's managed buckets are created in its own Workers account (`packages/sandbox/src/seed.mjs` runs this with
 * the token from the workflow). Then makes the one key those buckets share (`previewSharedKey.ts`), before anything
 * provisions them. Preview only. Neither the token nor the key is logged or returned: the answer says what happened to
 * the shared key, and for a refusal which call Cloudflare refused, its numbers and what it
 * said, which the deploy log shows once `publicRefusal` has taken names, ids and values out.
 */
export const previewStorageToken = internalAction({
  args: { token: v.string() },
  returns: v.object({
    outcome: v.string(),
    stage: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    status: v.optional(v.number()),
    codes: v.optional(v.array(v.number())),
    said: v.optional(v.string()),
  }),
  handler: async (ctx, args): Promise<SharedKeyOutcome> => {
    if (!isIsolatedPreview()) throw new Error("seed:previewStorageToken runs only on a preview deployment.");
    const token = args.token.trim();
    if (token === "") throw new Error("seed:previewStorageToken needs a token.");
    const { userId, unboundBuckets }: { userId: Id<"users">; unboundBuckets: string[] } = await ctx.runQuery(
      internal.functions.seed.previewSeedActor,
      {},
    );
    const actor: AdminActor = { userId, email: "alpha@supa.media" };
    await setSecretHandler(
      ctx,
      actor,
      MANAGED_R2_API_TOKEN_SECRET,
      token,
      "Preview only: creates this preview's pr<N>- buckets in its own Workers account.",
    );
    return await makePreviewSharedKey(ctx, {
      apiToken: token,
      accountId: managedAccountId(),
      buckets: unboundBuckets,
      store: async (value) =>
        await setSecretHandler(ctx, actor, PREVIEW_SHARED_KEY_SECRET, value, "Preview only: the one storage key its seeded workspaces share."),
    });
  },
});
