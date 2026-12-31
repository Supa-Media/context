import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { encryptSecret, requireKeyset } from "../../functions/lib/crypto";
import { personalScenario, chatBindingArgs } from "./fixtures.helpers";

describe("a connection records the folder it files into, rather than re-deriving it every pass", () => {
  /*
    THE FOLDER A CUSTOMER'S CONTENT IS WRITTEN INTO IS A FACT ABOUT THE
    CONNECTION, NOT A VALUE A DEPLOY RECOMPUTES.

    Gmail has always pinned it: `applyGmailConnectionBinding` writes
    `destinationFolder: existing ?? defaultGoogleDestinationFolder(...)`, so
    the answer is recorded at connect and the row keeps it. Chat and Calendar
    carried `existing?.chat?.destinationFolder` forward and stored nothing on
    a first connect, which left the folder to be re-resolved from a source
    constant on every single pass.

    That is not a cosmetic difference, because a Chat pass re-renders every
    day the contribution store still holds — up to a year of them. Changing
    the constant therefore rewrites a year of somebody's already-captured
    conversations at NEW KEYS, with no action by them and no notice. It
    happened: the constant moved from `2-areas/communications/daily` to
    `0-inbox/google-chat`.

    Relocating content is a privacy operation in this product, which is why
    `remapPrivacy` and `copyPrivacy` in `lib/fileOps.ts` exist — a move and
    even a copy carry the note's `note_overrides` exception with them, because
    an override names one exact path and a note that arrives at a new path
    arrives with none. A sync that re-renders to a new folder goes through
    neither, so a day the owner had marked `private` reappears at a path
    covered only by its new folder's default. Where that default is `team`,
    an exception the owner set by hand has been silently dropped.

    Pinning at connect is the half that stops it recurring; `sweepDueGoogleSyncs`
    records the resolved folder for rows written before this, which is the half
    that stops the ones already out there from floating.
  */
  test("a first chat connect records its destination folder on the row", async () => {
    const { t, owner, workspaceId } = await personalScenario();
    const keyset = requireKeyset();
    const context = { workspaceId: workspaceId as string };
    await t.mutation(internal.functions.chatProduct.applyChatConnectionBinding, {
      workspaceId,
      boundBy: owner,
      ...chatBindingArgs({}),
      encryptedRefreshToken: await encryptSecret("refresh-1", keyset, context),
      encryptedAccessToken: await encryptSecret("access-1", keyset, context),
    });

    const row = await t.run((ctx) =>
      ctx.db
        .query("googleConnections")
        .withIndex("by_workspace_address", (q) =>
          q.eq("workspaceId", workspaceId).eq("address", "person@example.invalid"),
        )
        .unique(),
    );
    // Recorded, not absent: an absent folder is one a later edit to
    // `defaultGoogleDestinationFolder` would answer differently — which is
    // exactly what happened on 2026-09-18, when Chat gained an account level.
    // A connection bound before that keeps what its row says; one bound after
    // it gets this account's own folder.
    expect(row?.chat?.destinationFolder).toBe("inbox/google-chat/person-at-example-invalid");
  });

});
