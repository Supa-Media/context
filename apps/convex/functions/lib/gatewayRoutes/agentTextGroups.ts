/**
 * `POST /agent-texts/group`: a tagged message, or a command, in an iMessage
 * group chat Tex is in (`functions/textGroups.ts`). Behind the texting Worker's
 * own secret, like the rest of `/agent-texts/*` (`agentTexts.ts`).
 *
 * `{ line, groupId, sender, participants, command?, mint? }` →
 * the chat's answer, with a fresh grant's token when one was minted. The
 * token is returned once and only its hash is stored. `groupId` is hashed with
 * the line before it reaches the database.
 *
 * A turn may carry `listed` and `readAt`: the app's own member list as it gave
 * it and when that read began. `{ line, groupId, roster }` is the same with no
 * turn (`agentTextGroupRoster.ts`).
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { chatMint, notKept } from "../accessHandOff/chatMint";
import { HOME_UNANSWERED, withHome } from "../chatHomes/withHome";
import type { MadeHome } from "../textGroupHome";
import { GATEWAY_SETTLE } from "../rowWatch/drain";
import { markedOnlyIfNarrowing } from "../rowWatch/objectFirst";
import { badRequest, json, stringField } from "../gatewayAuth";
import { isStagingSimulatedGroup } from "../stagingPersona";
import { agentTextsRosterHandler, readListed } from "./agentTextGroupRoster";
import { ENGAGEMENT_STYLES, groupKeyOf, MAX_GROUP_PARTICIPANTS, TEXTS_GROUP_GRANT_TTL_MS, type Engagement, type GroupAnswer } from "../../textGroups";

/** Sendblue's group ids are uuids; anything much longer is not one. */
const MAX_GROUP_ID = 200;

type Command =
  | { kind: "stop" }
  | { kind: "start" }
  | { kind: "speaks_up"; level: Engagement }
  | { kind: "invite"; slug: string; role?: "editor" | "member" }
  | { kind: "share_mail"; address: string; query?: string }
  | { kind: "unshare_mail"; address?: string };

function readCommand(value: unknown): Command | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "stop" || kind === "start") return { kind };
  if (kind === "speaks_up") {
    const level = (value as { level?: unknown }).level;
    return (ENGAGEMENT_STYLES as readonly unknown[]).includes(level) ? { kind, level: level as Engagement } : null;
  }
  if (kind === "share_mail" || kind === "unshare_mail") return readMailCommand(kind, value as Record<string, unknown>);
  const slug = (value as { slug?: unknown }).slug;
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 65) return null;
  if (kind === "invite") {
    const role = (value as { role?: unknown }).role;
    if (role === undefined) return { kind, slug };
    return role === "editor" || role === "member" ? { kind, slug, role } : null;
  }
  return null;
}

/** A mailbox shared with the chat, or no longer (`lib/textGroupMail.ts`). Bounds only; the mutation decides. */
function readMailCommand(kind: "share_mail" | "unshare_mail", value: Record<string, unknown>): Command | null {
  const address = value.address;
  const query = value.query;
  if (address !== undefined && (typeof address !== "string" || address.length === 0 || address.length > 254)) return null;
  if (query !== undefined && (typeof query !== "string" || query.length > 300)) return null;
  if (kind === "unshare_mail") return address === undefined ? { kind } : { kind, address };
  if (address === undefined) return null;
  return query === undefined ? { kind, address } : { kind, address, query };
}

/** At most 16 workspace slugs a text names, lowercase; anything else is dropped, never refused. */
function namedOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((slug): slug is string => typeof slug === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)))].slice(0, 16);
}

export async function agentTextsGroupHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  if (body.roster !== undefined) return await agentTextsRosterHandler(ctx, body);
  const line = stringField(body, "line");
  const groupId = stringField(body, "groupId");
  const sender = stringField(body, "sender");
  const participants = body.participants;
  const command = readCommand(body.command);
  if (line === null || groupId === null || sender === null || groupId.length > MAX_GROUP_ID || command === null) return badRequest();
  if (!Array.isArray(participants) || participants.length > MAX_GROUP_PARTICIPANTS * 2) return badRequest();
  // An entry that isn't a string still counts as somebody, never as nobody.
  const listed = participants.map((entry) => (typeof entry === "string" ? entry.slice(0, 320) : "?"));
  // The app's own list, when the turn read one; a list that can't be read as one is left out, never guessed at.
  const roster = readListed({ listed: body.listed, readAt: body.readAt });
  const mint = body.mint === true && command === undefined;
  const minting = await chatMint();
  const groupKey = await groupKeyOf(line, groupId);
  // A turn that may take people off a folder or a home: each object it touches hears it first, when it does (`textGroupsMarked.ts`).
  const marked = await ctx.runQuery(internal.functions.textGroupsMarked.turnWorkspaces, { groupKey });
  const turn = async (unlessNarrows: boolean, home?: MadeHome): Promise<GroupAnswer> => await ctx.runMutation(internal.functions.textGroups.applyGroupTurn, {
    line,
    groupKey,
    sender,
    participants: listed,
    ...(roster ?? {}),
    ...(command !== undefined ? { command } : {}),
    mint,
    // Only Tex's own word turns email matching on (`fd.groupEmailSenders`).
    ...(body.emailSenders === true ? { emailSenders: true } : {}),
    ...(body.routine === true ? { routine: true } : {}),
    // A routine somebody asked for (their job's report, their ask from another chat) reads their reach, as a text does.
    ...(body.routine === true && body.asked === true ? { asked: true } : {}),
    // The workspaces the text names (Tex's `worker/groupNamed.ts`): bounds only; the mutation checks each.
    ...(namedOf(body.named).length > 0 ? { named: namedOf(body.named) } : {}),
    ...minting.args,
    expiresAt: Date.now() + TEXTS_GROUP_GRANT_TTL_MS,
    ...(unlessNarrows ? { unlessNarrows: true } : {}),
    ...(home === undefined ? {} : { home }),
    // Set only by the staging door on the simulator's group (`STAGING_SIMULATED_GROUP`); a body cannot set it.
    ...(isStagingSimulatedGroup(body) ? { staging: true as const } : {}),
  });
  const answer = await withHome(ctx, async (home) => await markedOnlyIfNarrowing(ctx, marked, async (unlessNarrows) => await turn(unlessNarrows, home), { settle: GATEWAY_SETTLE }));
  if (answer === HOME_UNANSWERED) return notKept();
  if (answer.status !== "ready" || !answer.minted) return json(answer);
  const { kept, ...said } = answer;
  const accessToken = await minting.token(ctx, kept);
  return accessToken === null ? notKept() : json({ ...said, accessToken });
}

/**
 * `POST /agent-texts/group/home-session` `{ line, groupId }`: the chat's own short sign-in, its home alone, for the judge
 * that reads each group message in Tex's Worker (`lib/textGroupHomeSession.ts`). `{ status: "ready", accessToken,
 * expiresAt }`, the token returned once; `{ status: "none" }` when the chat has none (unknown, muted, no home yet).
 */
export async function agentTextsGroupHomeSessionHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const line = stringField(body, "line");
  const groupId = stringField(body, "groupId");
  if (line === null || groupId === null || groupId.length > MAX_GROUP_ID) return badRequest();
  const mint = await chatMint();
  const expiresAt = Date.now() + TEXTS_GROUP_GRANT_TTL_MS;
  const opened = await ctx.runMutation(internal.functions.textGroupHomeSession.openGroupHomeSession, {
    groupKey: await groupKeyOf(line, groupId),
    ...mint.args,
    expiresAt,
  });
  if (opened.status === "none") return json({ status: "none" });
  const accessToken = await mint.token(ctx, opened.kept);
  return accessToken === null ? notKept() : json({ status: "ready", accessToken, expiresAt });
}
