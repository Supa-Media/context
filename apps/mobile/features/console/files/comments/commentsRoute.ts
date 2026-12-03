/**
 * The app's door to comment items (projects/doc-collaboration, part 1): `POST /@<slug>/files/comments` on the gateway
 * beside the MCP endpoint, with the console grant (`apps/mcp/src/http/commentsRoute.js`). An agent does the same through
 * `fetch { id: "comments:" }` and `write { action: "comment", args: { action: "subscribe" | "unsubscribe" | "mute" } }`.
 *
 * Body `{workspaceId, filter?, follow?}`: the reader's items (`filter` all | comments | subscribed | mail), after a
 * Subscribe, Unsubscribe or Mute when `follow` is given. Answer `{served, items, counts, followed?}`; `served: false`
 * where the workspace's notes are not in their object yet, and the page then draws no comment tabs.
 *
 * A reply or a resolve needs no call here: the workspace object sees the note saved and marks the reader's item answered.
 */

import { askMailGateway } from "../../mailPage/useMailNotes";

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** `POST /@<slug>/files/comments` on the gateway that serves `mcpEndpoint`, or null for one this build cannot reach. */
export function commentsUrl(mcpEndpoint: string, slug: string | null | undefined): string | null {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  try {
    const parsed = new URL(mcpEndpoint);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}/@${slug}/files/comments`;
  } catch {
    return null;
  }
}

export type FollowMode = "subscribe" | "unsubscribe" | "mute" | "clear";

export interface CommentsCall {
  readonly filter?: "all" | "comments" | "subscribed" | "mail";
  readonly follow?: { readonly path: string; readonly mode: FollowMode; readonly thread?: string };
}

/** One call: the body's 200 answer, or null. */
export type CommentsAsk = (call: CommentsCall) => Promise<unknown | null>;

/** A grant-bearing ask of `url` for `workspaceId`, refused once and re-minted once (`askMailGateway`). */
export function commentsAsk(url: string, workspaceId: string, token: (refresh: false | { rejected: string }) => Promise<string>, fetchImpl?: typeof fetch): CommentsAsk {
  return (call) => askMailGateway({ url, token, body: { workspaceId, ...call }, ...(fetchImpl === undefined ? {} : { fetchImpl }) }).catch(() => null);
}

/** Subscribe, Unsubscribe or Mute: whether the gateway did it, and its fresh answer for the list. */
export async function follow(ask: CommentsAsk, path: string, mode: FollowMode, thread?: string): Promise<{ ok: boolean; answer: unknown | null }> {
  const answer = await ask({ filter: "all", follow: { path, mode, ...(thread === undefined ? {} : { thread }) } });
  const ok = answer !== null && typeof answer === "object" && (answer as { followed?: unknown }).followed === true;
  return { ok, answer };
}
