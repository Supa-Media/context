/**
 * The roster form of `POST /agent-texts/group` (`agentTextGroups.ts`): the app's own word on who is in a chat, with no
 * turn (`lib/chatRoster.ts`; `docs/decisions/texting-assistant/chat-homes.md`).
 *
 *  - `{ line, groupId, roster: { readAt, listed } }`: a whole list and when its read began;
 *  - `{ line, groupId, roster: { gone: [{ address, at }] } }`: who the app said went and when, when no list can be read;
 *  - either answers `{ status: "roster", outcome, people, numbers }`: counts, never who. `look: true` beside a list
 *    answers the same counts and changes nothing. `outcome: "unsure"` is a list holding an entry nobody can be told by,
 *    with somebody not found on it: read it again;
 *  - `{ roster: { chats: true } }` answers `{ status: "chats", keys }`: the chats that name somebody or keep a number;
 *  - `{ roster: { workspacesOf: key } }` answers `{ status: "workspaces", ids }`: the workspaces one chat's turn may change a
 *    row in (`textGroupsMarked.ts`), by id alone, none for a chat not known here. It changes nothing.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { MAX_ROSTER, type Gone } from "../chatRoster";
import { badRequest, json, stringField } from "../gatewayAuth";
import { GATEWAY_SETTLE } from "../rowWatch/drain";
import { objectFirst } from "../rowWatch/objectFirst";
import { groupKeyOf, type GroupAnswer } from "../../textGroups";

const MAX_GROUP_ID = 200;
/** An email address's own limit; a number is far under it. */
const MAX_ADDRESS = 320;
/** Reports in one call. */
const MAX_GONE = 64;

const isAddress = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= MAX_ADDRESS;
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** A list as a list, or null: an empty one, one too long, or one with an entry that is no address says nothing of who went. */
export function readListed(value: { listed?: unknown; readAt?: unknown }): { listed: string[]; readAt: number } | null {
  const { listed, readAt } = value;
  if (!isTime(readAt) || !Array.isArray(listed) || listed.length === 0 || listed.length > MAX_ROSTER || !listed.every(isAddress)) return null;
  return { listed, readAt };
}

function readGone(value: unknown): Gone[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_GONE) return null;
  const gone: Gone[] = [];
  for (const row of value as { address?: unknown; at?: unknown }[]) {
    if (!isAddress(row?.address) || !isTime(row.at)) return null;
    gone.push({ address: row.address, at: row.at });
  }
  return gone;
}

export async function agentTextsRosterHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const said = body.roster;
  if (typeof said !== "object" || said === null || Array.isArray(said)) return badRequest();
  const form = said as { chats?: unknown; gone?: unknown; listed?: unknown; readAt?: unknown; look?: unknown; workspacesOf?: unknown };
  if (form.workspacesOf !== undefined) {
    if (typeof form.workspacesOf !== "string" || !/^[0-9a-f]{64}$/.test(form.workspacesOf)) return badRequest();
    return json({ status: "workspaces", ids: await ctx.runQuery(internal.functions.textGroupsMarked.turnWorkspaces, { groupKey: form.workspacesOf }) });
  }
  if (form.chats === true) {
    const answer = await ctx.runQuery(internal.functions.texChatHomeCensus.census, { keys: true });
    return json({ status: "chats", keys: answer.keys ?? [] });
  }
  const line = stringField(body, "line");
  const groupId = stringField(body, "groupId");
  if (line === null || groupId === null || groupId.length > MAX_GROUP_ID) return badRequest();
  const look = form.look === true;
  const gone = form.gone === undefined ? null : readGone(form.gone);
  const list = form.gone === undefined ? readListed(form) : null;
  if ((gone === null && list === null) || (gone !== null && look)) return badRequest();
  const groupKey = await groupKeyOf(line, groupId);
  const apply = async (): Promise<GroupAnswer> =>
    await ctx.runMutation(internal.functions.textGroups.applyGroupTurn, {
      line,
      groupKey,
      sender: line,
      participants: [],
      mint: false,
      hashedAccessToken: "",
      hashedRefreshToken: "",
      expiresAt: 0,
      roster: gone !== null ? { gone } : { ...list!, ...(look ? { look } : {}) },
    });
  if (look) return json(await apply());
  // It may take people off a home: the object hears it first, as with a turn (`textGroupsMarked.ts`).
  const marked = await ctx.runQuery(internal.functions.textGroupsMarked.turnWorkspaces, { groupKey });
  const run = marked.reduceRight<() => Promise<GroupAnswer>>((inner, workspaceId) => () => objectFirst(ctx, workspaceId, inner, { settle: GATEWAY_SETTLE }), apply);
  return json(await run());
}
