import { ConvexError } from "convex/values";
import { objectServes } from "./fileBrowser/objectServes";
import { sendObjectOp, type ObjectMoveTarget } from "./objectFileOps";
import type { Visibility } from "./types";

/**
 * A note's visibility set through the gateway, in the workspace's object (`POST /files/visibility`), when the flag
 * `notes.app-visibility-in-objects` is on. The object decides and commits the row change itself
 * (`apps/mcp/src/workspaceStore/noteVisibility.js`); Convex applies the same row and writes the audit and activity
 * lines from the access mirror.
 *
 * The answer is one of three things, and the caller acts on each:
 *  - the visibility result, the same shape the Convex action returns;
 *  - `null`: fall back to the Convex action. That is the object not deciding this change (`409 not_object`), a 5xx,
 *    a network failure or timeout, a mint that failed, or an answer nobody listed here;
 *  - a thrown `ConvexError` shaped like the action's own refusal (`FORBIDDEN`, `PATH_INVALID`, `INVALID`), which must
 *    not fall back: the object has answered it.
 */

/** The flag that sends a note's visibility to the object. Off for everyone until it is launched. */
export const NOTE_VISIBILITY_FLAG = "notes.app-visibility-in-objects";

export interface ObjectVisibility {
  kind: "visibility";
  path: string;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
}

/** What the gateway is sent: the same fields the Convex action takes, without the workspace (which picks the object). */
export interface ObjectVisibilityBody {
  path: string;
  visibility: "private" | "team";
  members?: boolean;
  accounts?: boolean;
}

export async function objectNoteVisibility(
  target: ObjectMoveTarget,
  body: ObjectVisibilityBody,
): Promise<ObjectVisibility | null> {
  if (!objectServes(target.workspaceId)) return null;
  const answer = await sendObjectOp(target, "/files/visibility", body);
  if (answer === null) return null;
  const { status } = answer;
  if (status === 200) {
    const result = visibilityOf(answer.body);
    // The object has decided and committed the change; a body that does not say so cannot be re-sent as a Convex call.
    if (result === null) throw new ConvexError({ code: "UNKNOWN", message: "That did not work. Try again." });
    return result;
  }
  if (status === 409 && errorOf(answer.body) === "not_object") return null;
  if (status >= 500) return null;
  const refusal = REFUSALS[`${status}:${errorOf(answer.body) ?? ""}`];
  if (refusal === undefined) return null;
  throw new ConvexError({ code: refusal.code, message: refusal.message });
}

/**
 * The action's refusals, by status and error, as the Convex action names them. `400 invalid` covers the members/
 * accounts rules (members with team, accounts with private) that `refuseMembersWithout` raises.
 */
const REFUSALS: Record<string, { code: string; message: string }> = {
  "403:forbidden": { code: "FORBIDDEN", message: "You cannot change that here." },
  "400:path_invalid": {
    code: "PATH_INVALID",
    message: "Only markdown notes can have their own visibility. Set the folder's default instead.",
  },
  "400:invalid": { code: "INVALID", message: "That visibility cannot be set here." },
};

/**
 * Wraps the visibility action: with the flag on, the object is asked first and the action answers only when the object
 * does not decide. With the flag off, the action is called exactly as before.
 */
export function visibilityThroughObject<A extends { workspaceId: string }, R>(deps: {
  flagOn: boolean;
  object: (workspaceId: string, body: ObjectVisibilityBody) => Promise<R | null>;
  action: (args: A) => Promise<R>;
}): (args: A) => Promise<R> {
  return async (args) => {
    if (!deps.flagOn) return await deps.action(args);
    const { workspaceId, ...body } = args;
    const answered = await deps.object(workspaceId, body as unknown as ObjectVisibilityBody);
    return answered ?? (await deps.action(args));
  };
}

function errorOf(body: unknown): string | undefined {
  if (body === null || typeof body !== "object") return undefined;
  const error = (body as { error?: unknown }).error;
  return typeof error === "string" ? error : undefined;
}

function visibilityOf(body: unknown): ObjectVisibility | null {
  if (body === null || typeof body !== "object") return null;
  const row = body as Record<string, unknown>;
  if (row.kind !== "visibility" || typeof row.path !== "string") return null;
  if (!isVisibility(row.visibility) || !isVisibility(row.inherited) || typeof row.exception !== "boolean") return null;
  return { kind: "visibility", path: row.path, visibility: row.visibility, inherited: row.inherited, exception: row.exception };
}

/** A tier the object can name: `private`, `team`, or a group's `@scope`. */
function isVisibility(value: unknown): value is Visibility {
  return value === "private" || value === "team" || (typeof value === "string" && value.startsWith("@"));
}
