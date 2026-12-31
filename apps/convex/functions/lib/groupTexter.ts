/**
 * Who texted Tex in a group chat (Dev2, 2026-12-31: somebody who only texts in group chats did not count as active).
 *
 * A group turn's grant can't say it alone: a job's report, a check-in and an invited person's text can all run on an
 * account holder's grant and are logged as group turns too. So the mint of an account holder's own text puts its token
 * on the grant (`texGroup.textTokens`), and a finished group turn that ran on one of them names them on its mark
 * (`agentTurnMarks.texter`). Nothing else ever does, so nobody counts for a text they didn't send.
 *
 * Several are kept because a job a text starts mints on the same grant while that text's own turn is still running.
 */

import type { Doc, Id } from "../../_generated/dataModel";

/** Hashed tokens of an account holder's own texts kept on their grant for a chat, newest first. */
export const KEPT_TEXT_TOKENS = 8;

type TexGroup = NonNullable<Doc<"oauthGrants">["texGroup"]>;

/** The grant's `textTokens` after a mint: `own` is this mint's hashed token when it is the holder's own text, else null. */
export function textTokensAfter(before: TexGroup | undefined, own: string | null): Pick<TexGroup, "textTokens"> {
  const tokens = [...(own === null ? [] : [own]), ...(before?.textTokens ?? [])].slice(0, KEPT_TEXT_TOKENS);
  return tokens.length === 0 ? {} : { textTokens: tokens };
}

/** The account whose own text a finished group turn answered, or null: a guest's, or nobody's. */
export function groupTexterOf(grant: Pick<Doc<"oauthGrants">, "userId" | "texGroup"> | null, hashedAccessToken: string): Id<"users"> | null {
  if (grant?.texGroup?.textTokens?.includes(hashedAccessToken) !== true) return null;
  return grant.userId;
}
