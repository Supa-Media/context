import { ConvexError } from "convex/values";
import type { ObjectMoved, ObjectMoveTarget } from "./objectFileOps";

/**
 * One move, archive, trash or restore: the workspace's object makes it, through the gateway, or it is not made. An
 * object nobody could ask (no network, a restart) is reported as a change that did not go through, never as a note
 * that is gone, so a person can press again and the offline queue sends it later instead of setting it aside.
 */
export async function throughObject(
  target: ObjectMoveTarget,
  ask: (target: ObjectMoveTarget) => Promise<ObjectMoved | null>,
): Promise<ObjectMoved> {
  const moved = await ask(target);
  if (moved === null) throw notDone();
  return moved;
}

const notDone = () => new ConvexError({ code: "UNKNOWN", message: "That did not work. Try again." });

/**
 * A copy or a duplicate, which the gateway still leaves to the Convex action for a folder, a file that is not a note
 * and one with its own list of people. Convex's copy of the tree stopped being kept (2026-12-26), so its "there is no
 * such note" says nothing about one made since, and is not repeated.
 */
export async function copyThroughObject<T>(
  target: ObjectMoveTarget,
  ask: (target: ObjectMoveTarget) => Promise<ObjectMoved | null>,
  otherwise: () => Promise<T>,
): Promise<ObjectMoved | T> {
  const copied = await ask(target);
  if (copied !== null) return copied;
  try {
    return await otherwise();
  } catch (error) {
    if (error instanceof ConvexError && (error.data as { code?: unknown } | null)?.code === "FILE_NOT_FOUND") throw notDone();
    throw error;
  }
}
