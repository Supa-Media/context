import { describe, expect, test } from "vitest";
import { api, internal } from "../../_generated/api";
import { asUser, errorCode } from "../fixtures.helpers";
import { encryptSecret, requireKeyset } from "../../functions/lib/crypto";
import {
  GMAIL_SCOPE,
  CHAT_MESSAGES_SCOPE,
  CHAT_SPACES_SCOPE,
  personalScenario,
  chatBindingArgs,
  gmailArgs,
} from "./fixtures.helpers";

/* ==========================================================================
 * Adversarial review, 2026-09-08. Everything below was added by the review of
 * this change rather than by the change itself, and each block names the
 * attack it runs rather than the feature it exercises.
 * ========================================================================== */

describe("a disconnect is not undone by adding a different product", () => {
  /**
   * The second half: even when Google hands back a grant that DOES still
   * cover Gmail (`include_granted_scopes=true` unions whatever the client
   * still holds, and a revoke that failed silently would leave it holding
   * mail), reviving the row for a Chat connect must not put Gmail back on the
   * live `products` set. The settings object survives — a mailbox slug is a
   * folder somebody's mail is already sitting in, and renaming it is a
   * migration nobody asked for.
   *
   * Sabotage: drop `revived ? [] : …` in `applyChatConnectionBinding` and
   * `products` comes back `["gmail", "chat"]`.
   */
  test("reviving a disconnected row for chat enables chat alone, keeping gmail's settings for a deliberate reconnect", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    const keyset = requireKeyset();
    const context = { workspaceId: workspaceId as string };
    const address = await gmailArgs(t, workspaceId, owner);
    const connection = await t.run((ctx) =>
      ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) => q.eq("workspaceId", workspaceId).eq("address", address))
        .unique(),
    );
    await asUser(t, owner).mutation(api.functions.googleConnect.disconnectGoogleConnection, {
      workspaceId,
      connectionId: connection!._id,
    });

    await t.mutation(internal.functions.chatProduct.applyChatConnectionBinding, {
      workspaceId,
      boundBy: owner,
      address,
      googleAccountId: "google-1",
      scopes: [GMAIL_SCOPE, CHAT_MESSAGES_SCOPE, CHAT_SPACES_SCOPE],
      accessTokenExpiresAt: Date.now() + 3_600_000,
      encryptedRefreshToken: await encryptSecret("refresh-revived", keyset, context),
      encryptedAccessToken: await encryptSecret("access-revived", keyset, context),
    });

    const row = await t.run((ctx) => ctx.db.get(connection!._id));
    expect(row!.products).toEqual(["chat"]);
    expect(row!.disconnectedAt).toBeUndefined();
    // Kept, so a later deliberate Gmail reconnect lands in the same folder.
    expect(row!.gmail?.mailboxSlug).toBe("person-at-example-invalid");
    // ...and a Gmail reconnect is what puts it back, deliberately.
    await t.mutation(internal.functions.googleConnect.applyGmailConnectionBinding, {
      workspaceId,
      boundBy: owner,
      address,
      mailboxSlug: "person-at-example-invalid",
      googleAccountId: "google-1",
      scopes: [GMAIL_SCOPE, CHAT_MESSAGES_SCOPE, CHAT_SPACES_SCOPE],
      backfillDays: 90,
      folders: ["inbox", "sent"],
      attachmentMode: "store",
      attachmentRetentionDays: 90,
      accessTokenExpiresAt: Date.now() + 3_600_000,
      encryptedRefreshToken: await encryptSecret("refresh-again", keyset, context),
      encryptedAccessToken: await encryptSecret("access-again", keyset, context),
    });
    expect((await t.run((ctx) => ctx.db.get(connection!._id)))!.products.sort()).toEqual(["chat", "gmail"]);
  });
});

describe("a grant narrower than the row's products is reported, not just recorded", () => {
  /**
   * The half of the scope-union gap this change did not name: BOTH fixes can
   * be in place and Google can still hand back less than was asked for (the
   * person unticks a box on the consent screen; an admin policy refuses a
   * restricted scope). The grant is recorded verbatim and the slice honestly
   * recomputed to `[]` — that rule is right and is untouched — but until this,
   * NOTHING anywhere read that empty slice. The row went on to say
   * `health: "backfilling"` beside a `products` still listing Gmail, and the
   * first thing to notice would have been a 403 from Google inside a mail
   * sync that is not built yet.
   *
   * Sabotage: restore the unconditional `health: "backfilling"` and both
   * assertions below fail.
   */
  // A row made before the minimum consent: the narrowed grant cannot be
  // mended by a reconnect under the minimum, so it moves to the minimum and
  // AI waits for the person's AI consent (`lib/googleConnect/consentPlan.ts`).
  test("adding chat with a grant that dropped gmail moves a row made before to the minimum consent, not to a reconnect", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    const keyset = requireKeyset();
    const context = { workspaceId: workspaceId as string };
    const address = await gmailArgs(t, workspaceId, owner);
    await t.run(async (ctx) => {
      const made = await ctx.db.query("googleConnections").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      await ctx.db.patch(made!._id, { consentPlan: undefined });
    });

    await t.mutation(internal.functions.chatProduct.applyChatConnectionBinding, {
      workspaceId,
      boundBy: owner,
      address,
      googleAccountId: "google-1",
      scopes: [CHAT_MESSAGES_SCOPE, CHAT_SPACES_SCOPE],
      accessTokenExpiresAt: Date.now() + 3_600_000,
      encryptedRefreshToken: await encryptSecret("refresh-narrow", keyset, context),
      encryptedAccessToken: await encryptSecret("access-narrow", keyset, context),
    });

    const row = await t.run((ctx) =>
      ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) => q.eq("workspaceId", workspaceId).eq("address", address))
        .unique(),
    );
    // Unchanged: the record is still honest about the narrow grant.
    expect(row!.gmail?.scopes).toEqual([]);
    expect(row!.consentPlan).toBe("split");
    expect(row!.health).not.toBe("reconnect_required");
  });

  test("a complete union grant is still an ordinary backfill with no error", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    const keyset = requireKeyset();
    const context = { workspaceId: workspaceId as string };
    const address = await gmailArgs(t, workspaceId, owner);

    await t.mutation(internal.functions.chatProduct.applyChatConnectionBinding, {
      workspaceId,
      boundBy: owner,
      address,
      googleAccountId: "google-1",
      scopes: [GMAIL_SCOPE, CHAT_MESSAGES_SCOPE, CHAT_SPACES_SCOPE],
      accessTokenExpiresAt: Date.now() + 3_600_000,
      encryptedRefreshToken: await encryptSecret("refresh-union", keyset, context),
      encryptedAccessToken: await encryptSecret("access-union", keyset, context),
    });

    const row = await t.run((ctx) =>
      ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) => q.eq("workspaceId", workspaceId).eq("address", address))
        .unique(),
    );
    expect(row!.health).toBe("backfilling");
    expect(row!.errorCode).toBeUndefined();
    expect(row!.lastError).toBeUndefined();
  });

  /**
   * Under the minimum consent the standard grant reads nothing of Chat: the
   * product binds on the person's choice and AI's reads wait for the agent
   * consent, so identity alone is a healthy bind, not a reconnect.
   */
  test("a first Chat bind on identity alone is a split row, never a reconnect", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    const keyset = requireKeyset();
    const context = { workspaceId: workspaceId as string };
    await t.mutation(internal.functions.chatProduct.applyChatConnectionBinding, {
      workspaceId,
      boundBy: owner,
      ...chatBindingArgs({ scopes: ["openid"] }),
      encryptedRefreshToken: await encryptSecret("refresh-empty", keyset, context),
      encryptedAccessToken: await encryptSecret("access-empty", keyset, context),
    });
    const row = await t.run((ctx) =>
      ctx.db
        .query("googleConnections")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique(),
    );
    expect(row!.consentPlan).toBe("split");
    expect(row!.health).not.toBe("reconnect_required");
    expect(row!.chat?.scopes).toEqual([]);
  });
});

