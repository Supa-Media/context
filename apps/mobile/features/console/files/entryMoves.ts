import { ConvexError } from "convex/values";
import type { ObjectMoved, ObjectMoveTarget } from "./objectFileOps";

/**
 * One move, archive, trash, restore, copy or duplicate: the workspace's object makes it, through the gateway, or it is not made. An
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
