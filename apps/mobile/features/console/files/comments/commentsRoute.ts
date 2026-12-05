/**
 * The app's door to comment items (projects/doc-collaboration, part 1): `POST /@<slug>/files/comments` on the gateway
 * beside the MCP endpoint, with the console grant (`apps/mcp/src/http/commentsRoute.js`). An agent does the same through
 * `fetch { id: "comments:" }` and `write { action: "comment", args: { action: "subscribe" | "unsubscribe" | "mute" } }`.
 *
 * Body `{workspaceId, filter?, follow?}`: the reader's items (`filter` all | comments | subscribed | mail), after a
 * Subscribe, Unsubscribe or Mute when `follow` is given. Answer `{served, items, counts, subscriptions, followed?}`;
 * `served: false` where the workspace's notes are not in their object yet, and the page then draws no comment tabs.
 * Body `{workspaceId, check: {path, names}}` instead: `{served, found, cantOpen, unknown}`, who can't be mentioned.
 * `read: {path, thread}` says the reader saw a thread; `email: {enabled?, timeZone?}` turns their comment email on or off,
 * or reads it back, answered as `email: {enabled, timeZone}`.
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
  /** Who of `names` can't be mentioned in the note at `path`; asked on its own, never beside `follow`. */
  readonly check?: { readonly path: string; readonly names: readonly string[] };
  /** The reader saw these comments (one thread, or the note's): the comment email leaves them out. */
  readonly read?: { readonly path: string; readonly thread?: string };
  /** The reader's own comment email here: turned on or off with the device's zone, or with neither, read back. */
  readonly email?: { readonly enabled?: boolean; readonly timeZone?: string };
}

/** Whether the door's answer says the comment email is on, or null where it does not say (or could not change it). */
export function emailOn(answer: unknown): boolean | null {
  const email = answer !== null && typeof answer === "object" ? (answer as { email?: unknown }).email : undefined;
  if (email === null || typeof email !== "object") return null;
  const enabled = (email as { enabled?: unknown }).enabled;
  return typeof enabled === "boolean" ? enabled : null;
}

/** The device's IANA zone, for the email's quiet hours, or undefined where the runtime can't say. */
export function deviceTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && zone !== "" && zone.length <= 64 ? zone : undefined;
  } catch {
    return undefined;
  }
}

const THREAD_ID = /^[a-z0-9]{4,12}$/;

/** Tell the door the reader saw a thread, so the comment email doesn't send it again. Never fails a caller. */
export function markRead(ask: CommentsAsk, path: string, thread: string): void {
  if (path === "" || !THREAD_ID.test(thread)) return;
  void ask({ filter: "mail", read: { path, thread } }).catch(() => null);
}

/** One call: the body's 200 answer, or null. */
export type CommentsAsk = (call: CommentsCall) => Promise<unknown | null>;

/** A grant-bearing ask of `url` for `workspaceId`, refused once and re-minted once (`askMailGateway`). */
export function commentsAsk(url: string, workspaceId: string, token: (refresh: false | { rejected: string }) => Promise<string>, fetchImpl?: typeof fetch): CommentsAsk {
  return (call) => askMailGateway({ url, token, body: { workspaceId, ...call }, ...(fetchImpl === undefined ? {} : { fetchImpl }) }).catch(() => null);
}

/** The gateway names at most this many in one check, as a comment holds at most this many mentions. */
const CHECK_NAMES = 10;

/** The handles a check's answer refuses: can't open the note, or can't be confirmed to (refused the same). */
export function refusedHandles(answer: unknown): string[] | null {
  if (answer === null || typeof answer !== "object" || (answer as { served?: unknown }).served !== true) return null;
  const { cantOpen, unknown } = answer as { cantOpen?: unknown; unknown?: unknown };
  const names = [...(Array.isArray(cantOpen) ? cantOpen : []), ...(Array.isArray(unknown) ? unknown : [])];
  return names.filter((name): name is string => typeof name === "string").map((name) => name.replace(/^@/, "").toLowerCase());
}

/** Who of `handles` can't be mentioned in `path`, asked in batches; null where the door could not say. */
export async function cantMention(ask: CommentsAsk, path: string, handles: readonly string[]): Promise<Set<string> | null> {
  const refused = new Set<string>();
  for (let at = 0; at < handles.length; at += CHECK_NAMES) {
    const names = refusedHandles(await ask({ check: { path, names: handles.slice(at, at + CHECK_NAMES) } }));
    if (names === null) return null;
    for (const name of names) refused.add(name);
  }
  return refused;
}

/** Subscribe, Unsubscribe or Mute: whether the gateway did it, and its fresh answer for the list. */
export async function follow(ask: CommentsAsk, path: string, mode: FollowMode, thread?: string): Promise<{ ok: boolean; answer: unknown | null }> {
  const answer = await ask({ filter: "all", follow: { path, mode, ...(thread === undefined ? {} : { thread }) } });
  const ok = answer !== null && typeof answer === "object" && (answer as { followed?: unknown }).followed === true;
  return { ok, answer };
}
