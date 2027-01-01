import { ConvexError } from "convex/values";
import { sendObjectOp, type ObjectMoveTarget } from "./objectFileOps";
import type { GrantWrite } from "./shareDialog/grants";
import type { Visibility } from "./types";

/**
 * Who can see a note or folder, changed through the gateway in the workspace's object (`POST /files/visibility`,
 * `apps/mcp/src/live/noteVisibilityRoute.js`). The object holds the only live copy of who can see what, so there is
 * nowhere else to send a change it did not take: a request nobody answered is a change that did not go through, and
 * the person can press again.
 */

export interface ObjectVisibility {
  kind: "visibility";
  path: string;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
}

/** What the gateway is sent for a tier. The workspace is not in it: that picks the object. */
export interface ObjectVisibilityBody {
  path: string;
  kind?: "file" | "folder";
  visibility: "private" | "team";
  members?: boolean;
  accounts?: boolean;
}

/** The share dialog's whole list for one path, with what the dialog read, so a change made elsewhere is not undone. */
export interface ObjectShareListBody extends GrantWrite {
  path: string;
  kind: "file" | "folder";
  expectedRow?: string;
}

const unknown = () => new ConvexError({ code: "UNKNOWN", message: "That did not work. Try again." });

/** One note's or folder's tier. Throws the refusal in the words the person sees. */
export async function objectNoteVisibility(target: ObjectMoveTarget, body: ObjectVisibilityBody): Promise<ObjectVisibility> {
  const answer = await sendObjectOp(target, "/files/visibility", body);
  if (answer === null) throw unknown();
  if (answer.status === 200) {
    const result = visibilityOf(answer.body);
    if (result === null) throw unknown();
    return result;
  }
  const code = errorOf(answer.body)?.toUpperCase() ?? "";
  const message = Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : undefined;
  if (message === undefined) throw unknown();
  throw new ConvexError({ code, message });
}

const REFUSALS: Record<string, string> = {
  FORBIDDEN: "You cannot change that here.",
  NOT_FOUND: "That file does not exist.",
  PATH_INVALID: "Only markdown notes can have their own visibility. Set the folder's default instead.",
  INVALID: "That visibility cannot be set here.",
};

/** One path's whole list: `null` once it lands, else the refusal's code (`grantProblem` has the words). */
export async function objectShareList(target: ObjectMoveTarget, body: ObjectShareListBody): Promise<string | null> {
  const answer = await sendObjectOp(target, "/files/visibility", body);
  if (answer?.status === 200) return null;
  return errorOf(answer?.body)?.toUpperCase() ?? "UNKNOWN";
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
  if (!isTier(row.visibility) || !isTier(row.inherited) || typeof row.exception !== "boolean") return null;
  return { kind: "visibility", path: row.path, visibility: row.visibility, inherited: row.inherited, exception: row.exception };
}

/** A tier, or a folder's `@scope` a note inherits. */
function isTier(value: unknown): value is Visibility {
  return value === "private" || value === "team" || (typeof value === "string" && value.startsWith("@"));
}
