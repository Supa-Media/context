import { ConvexError } from "convex/values";
import { toFileError } from "./browser";
import type { ObjectMoved, ObjectMoveTarget } from "./objectFileOps";

/**
 * One move, archive, trash or restore: the workspace's object first, through the gateway, and the Convex action where
 * the object leaves it there.
 *
 * Convex's copy of the file tree is stopped (`files.tree-copy-stopped`), so its "that file does not exist" about a note
 * made since says nothing. Where the object handed the change over, that is the answer there is. Where nobody could ask
 * the object (no network, a restart), it is not: the change is reported as not gone through, so a person can press again
 * and the offline queue sends it later instead of setting it aside (Dev2, 2026-12-30).
 */
export async function throughObject<T>(
  target: ObjectMoveTarget,
  ask: (target: ObjectMoveTarget) => Promise<ObjectMoved | null>,
  otherwise: () => Promise<T>,
): Promise<ObjectMoved | T> {
  let unanswered = false;
  const moved = await ask({ ...target, onUnanswered: () => { unanswered = true; } });
  if (moved !== null) return moved;
  try {
    return await otherwise();
  } catch (error) {
    if (unanswered && toFileError(error).code === "FILE_NOT_FOUND") {
      throw new ConvexError({ code: "UNKNOWN", message: "That did not go through. Try again in a moment." });
    }
    throw error;
  }
}
