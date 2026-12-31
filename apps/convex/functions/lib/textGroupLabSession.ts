/**
 * A LAB TEST CHAT IN ONE OF A DEVELOPER'S OWN GROUP CHATS (plan `@supa/projects/tex-test-chats/plan.md`, step 5;
 * Steve Jobs, 2026-12-06: "group test chats, sending as yourself", never as another member, since that would spend
 * someone else's reach).
 *
 * Tex's Worker runs a group test turn as a real group turn runs (`/agent-texts/group`), on a home-only grant of the
 * chat's own (`textGroupHomeOnly.ts`), but nobody texted, so nothing of the chat may change: no roster, no reach kept
 * on the row, no sponsor, no introduction, no check-in armed. This writes one thing, a grant:
 *
 *  - held by the developer, who must be one of the chat's people (`homeUsers`), as the asker of a real turn is;
 *  - reading the chat's own reach as last worked out on the row (`reach`, `reachPeople`, `reachGuests`), never the
 *    developer's wider one: least privilege, and the gateway re-checks every row per request for the holder and every
 *    one of `reachPeople` (`liveGrants.ts`), so it can only read less than the chat reads, never more;
 *  - marked `lab`, so a real turn's grant is never reused for it and it is never reused for a real turn;
 *  - fifteen minutes long, like a real turn's, asked again for every test text.
 *
 * Every refusal is the same answer (`refused`): a caller who is not a developer, a chat that does not exist and a chat
 * they are not in. A chat with no sponsor, or one muted, has no turn to test.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { SCOPE_READ, SCOPE_WRITE } from "./consentScopes";
import { heldBy, type ChatKey, type KeptChat } from "./accessHandOff/chatConnection";
import { keptChat } from "./accessHandOff/chatRows";
import { recordAudit } from "./audit";
import { phoneSignInPaused } from "./emailProof";
import { ensureGroupClient } from "./textGroupClient";
import { chatHomeOf } from "./textGroupHome";
import { chatPerson, handleOf } from "./textGroupAccounts";
import { pinnedContextWorkspace } from "./pinnedContext";
import { accountTimeZone } from "./routines/access";
import { effectiveTimeZone } from "./routines/model";
import { personalWorkspaceOf } from "../textLinks";
import { speaksUpOf } from "./texChatRules";
import { engagementOf } from "../textGroups";

const TEXTS_GROUP_CLIENT_ID = "context_texts_group";
const TEXTS_GROUP_CLIENT_NAME = "Tex (group chats)";
export const GROUP_KEY = /^[0-9a-f]{64}$/;

export type LabGroupAnswer =
  | { status: "refused" }
  | { status: "muted" }
  | ({
      status: "ok";
      slug: string;
      timeZone: string;
      handle: string;
      people: { handle: string; name?: string }[];
      kept?: KeptChat;
    } & ReturnType<typeof engagementOf>);

/** The developer's newest linked number, as their own texts come from it, or null. */
async function ownPhone(ctx: MutationCtx, userId: Id<"users">): Promise<string | null> {
  const links = await ctx.db.query("phoneLinks").withIndex("by_user", (q) => q.eq("userId", userId)).take(20);
  return links.sort((a, b) => b.linkedAt - a.linkedAt)[0]?.phone ?? null;
}

/**
 * The grant for one group test text, by `developer` (already checked to be one) in the chat `groupKey`. Writes the
 * `lab` grant and an audit row, nothing else.
 */
export async function labGroupSession(
  ctx: MutationCtx,
  input: { developer: Id<"users">; groupKey: string; key: ChatKey; hashedRefreshToken: string; expiresAt: number },
): Promise<LabGroupAnswer> {
  if (!GROUP_KEY.test(input.groupKey)) return { status: "refused" };
  const chat = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", input.groupKey)).unique();
  if (chat === null || !(chat.homeUsers ?? []).includes(input.developer)) return { status: "refused" };
  if (speaksUpOf(chat) === "off") return { status: "muted" };
  const pinned = await pinnedContextWorkspace(ctx);
  const sponsor = chat.sponsorId;
  if (pinned === null || sponsor === undefined || (await ctx.db.get(sponsor)) === null) return { status: "refused" };
  if ((await phoneSignInPaused(ctx, input.developer)) || (await phoneSignInPaused(ctx, sponsor))) return { status: "refused" };
  const meterWorkspace = await personalWorkspaceOf(ctx, sponsor);
  if (meterWorkspace === null || (await chatHomeOf(ctx, chat._id)) === null) return { status: "refused" };

  await ensureGroupClient(ctx, TEXTS_GROUP_CLIENT_ID, TEXTS_GROUP_CLIENT_NAME);
  await heldBy(ctx, input.key, input.developer);
  const texGroup = {
    groupId: chat._id,
    coViewerIds: [] as Id<"users">[],
    meterWorkspaceId: meterWorkspace,
    homeOnly: true as const,
    reachFor: "asker" as const,
    reach: chat.reach ?? [],
    reachPeople: chat.reachPeople ?? [],
    reachGuests: chat.reachGuests ?? [],
    taggerId: input.developer,
    lab: true as const,
  };
  const token = { scopes: [SCOPE_READ, SCOPE_WRITE], texGroup, hashedRefreshToken: input.hashedRefreshToken, hashedAccessToken: input.key.hashedAccessToken, accessTokenExpiresAt: input.expiresAt };
  // One lab grant per developer per chat, its token replaced each text (an earlier one runs out on its own).
  const grants = await ctx.db.query("oauthGrants").withIndex("by_workspace_user", (q) => q.eq("workspaceId", pinned._id).eq("userId", input.developer)).collect();
  const kept = grants.find((g) => g.clientId === TEXTS_GROUP_CLIENT_ID && g.status === "active" && g.texGroup?.lab === true && g.texGroup.groupId === chat._id);
  if (kept === undefined) await ctx.db.insert("oauthGrants", { workspaceId: pinned._id, userId: input.developer, clientId: TEXTS_GROUP_CLIENT_ID, ...token, status: "active", createdAt: Date.now() });
  else await ctx.db.patch(kept._id, token);
  await recordAudit(ctx, {
    workspaceId: pinned._id,
    actorUserId: input.developer,
    actorClientId: TEXTS_GROUP_CLIENT_ID,
    action: "texts.group.lab_session.opened",
    paths: [],
    details: { homeOnly: true, reachFor: "asker", lab: true },
  });
  const minted = await keptChat(ctx, input.key, input.expiresAt);
  return { ...(minted === undefined ? {} : { kept: minted }), status: "ok", slug: pinned.slug, timeZone: effectiveTimeZone(undefined, await accountTimeZone(ctx, input.developer)), handle: await handleOf(ctx, input.developer), people: await peopleOf(ctx, chat), ...engagementOf(chat) };
}

/** The chat's people with an account, by handle and name: never a number. */
async function peopleOf(ctx: MutationCtx, chat: Doc<"textGroups">): Promise<{ handle: string; name?: string }[]> {
  const people: { handle: string; name?: string }[] = [];
  for (const userId of [...new Set(chat.homeUsers ?? [])].slice(0, 32)) {
    const { handle, name } = await chatPerson(ctx, "", userId);
    if (handle !== "") people.push({ handle, ...(name ? { name } : {}) });
  }
  return people;
}
