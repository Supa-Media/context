import { parseKey } from "./keys";
import type { KeyValueStore } from "./memory";
import type { LiveQueue, NotesSide } from "./otherSide";
import { onThisMac } from "./thisMac";

/** `takeOtherSide`, fetched only where something waits on the other side, which is nearly nobody. */
export async function takeOtherSide(store: KeyValueStore, workspaceId: string, side: NotesSide, live: LiveQueue): Promise<void> {
  const there = side === "mac" ? workspaceId : onThisMac(workspaceId);
  const waits = (await store.keys()).map(parseKey).some((key) => key?.workspaceId === there && (key.kind === "outbox" || key.kind === "draft" || key.kind === "collaboration"));
  if (!waits) return;
  const code = process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? // Never a reason to reload the page: it is asked again the next time.
      await import("./otherSide")
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./otherSide") as typeof import("./otherSide"));
  await code.takeOtherSide(store, workspaceId, side, live);
}
