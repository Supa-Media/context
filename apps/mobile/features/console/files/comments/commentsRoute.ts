/**
 * The app's door to comment items (projects/doc-collaboration, part 1), beside the MCP endpoint as `/files/mail` is:
 * a POST with the console grant and an `action`, which the gateway answers from the workspace object's comment calls
 * (`apps/mcp/src/workspaceStore/serveComments.js`). The same calls are MCP actions, so an agent can do each of these:
 *
 * - `inbox` `{filter?}` → `{served, items, counts}`: the reader's comment items (`mailPage/commentInbox.ts`).
 * - `check` `{path, names}` → `{served, found, names: [{name, kind, ok}]}`: who among `names` may open the note.
 * - `follow` `{path, mode, thread?}` → `{served, found, ok}`: `subscribe` | `unsubscribe` | `mute` | `clear`, and with no
 *   mode, the reader's standing on the note (`{subscribed}`) where the gateway says it.
 * - `answer` `{path, thread}` → `{served, found, answered}`: the reader replied or resolved there.
 *
 * Every answer is read defensively: a gateway that does not serve a call answers null, and the control that needs it
 * is not drawn.
 */

import { askMailGateway } from "../../mailPage/useMailNotes";

/** The gateway's `/files/comments` address beside the MCP endpoint, or null for one this build cannot reach. */
export function commentsUrl(mcpEndpoint: string): string | null {
  try {
    const parsed = new URL(mcpEndpoint);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}/files/comments`;
  } catch {
    return null;
  }
}

/** One call: the body's 200 answer, or null. */
export type CommentsAsk = (body: Record<string, unknown>) => Promise<unknown | null>;

/** A grant-bearing ask of `url`, refused once and re-minted once (`askMailGateway`). */
export function commentsAsk(url: string, token: (refresh: false | { rejected: string }) => Promise<string>, fetchImpl?: typeof fetch): CommentsAsk {
  return (body) => askMailGateway({ url, token, body, ...(fetchImpl === undefined ? {} : { fetchImpl }) }).catch(() => null);
}

export type FollowMode = "subscribe" | "unsubscribe" | "mute" | "clear";

const served = (answer: unknown): Record<string, unknown> | null =>
  answer !== null && typeof answer === "object" && (answer as { served?: unknown }).served === true ? (answer as Record<string, unknown>) : null;

/** Subscribe, Unsubscribe or Mute: whether the gateway did it. */
export async function follow(ask: CommentsAsk, path: string, mode: FollowMode, thread?: string): Promise<boolean> {
  const answer = served(await ask({ action: "follow", path, mode, ...(thread === undefined ? {} : { thread }) }));
  return answer?.ok === true;
}

/** Whether the reader follows the whole note, or null when the gateway does not say (the bell is then not drawn). */
export async function subscribed(ask: CommentsAsk, path: string): Promise<boolean | null> {
  const answer = served(await ask({ action: "follow", path }));
  return typeof answer?.subscribed === "boolean" ? answer.subscribed : null;
}

/** The reader answered this thread here (replied or resolved): its item is read. */
export async function answer(ask: CommentsAsk, path: string, thread: string): Promise<void> {
  await ask({ action: "answer", path, thread });
}

/** The mention check's answer for `names` on the note at `path`, or null where it was not served. */
export async function check(ask: CommentsAsk, path: string, names: readonly string[]): Promise<unknown | null> {
  return served(await ask({ action: "check", path, names: names.slice(0, 10) }));
}
