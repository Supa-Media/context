/**
 * Who reads through a grant (`/gateway/grant-reader`, `apps/convex/functions/lib/gatewayRoutes/grantReader.ts`): the
 * person the access token belongs to, as the workspace object judging an outsider's grant needs them
 * (`workspaceStore/grantView.js`). Ids and addresses only; never a token back.
 */

export function createGrantReaderMethods({ post }) {
  return {
    /**
     * `{ userId, emails, blocks, blocked, reviewer, workspace }` for the token's own person: their confirmed addresses,
     * whether they have blocked anyone and who (`blocked` is `null` from a control plane that does not list them), whether the account is the reserved reviewer, and whether `workspaceId` names a
     * workspace at all. `null` for a dead token or any other answer.
     */
    async grantReader(accessToken, workspaceId) {
      const parsed = await post("/gateway/grant-reader", { accessToken, workspaceId });
      const reader = parsed?.reader;
      if (reader === null || typeof reader !== "object" || Array.isArray(reader)) return null;
      if (typeof reader.userId !== "string" || !Array.isArray(reader.emails) || typeof reader.blocks !== "boolean" || typeof reader.reviewer !== "boolean" || typeof reader.workspace !== "boolean") return null;
      const blocked = Array.isArray(reader.blocked) && reader.blocked.every((id) => typeof id === "string") ? reader.blocked : null;
      return { userId: reader.userId, emails: reader.emails.filter((email) => typeof email === "string"), blocks: reader.blocks, blocked, reviewer: reader.reviewer, workspace: reader.workspace };
    },
  };
}
