import { useState } from "react";
import { useArming, type Arming } from "../useArming";

/** In place of a row's detail while its removal is on its way. */
export const REMOVING = "Removing…";
/** A removal that did not get through: said until one does, because the app or Mac may still be connected. */
export const REMOVAL_FAILED = "Couldn't remove it yet, so it may still have access. Try again.";

/**
 * Remove on a connected app or a Mac: two presses, and what became of them.
 *
 * `removal` is the server's own word for where it stands, so a failure is still said after leaving the page and
 * coming back. A press that never reached the server is known only here. The row goes when the connection has really
 * ended, never on the press.
 */
export function useRemoval(remove: () => Promise<unknown>, removal: "removing" | "failing" | undefined): { armed: Arming; removing: boolean; failed: boolean } {
  const [refused, setRefused] = useState(false);
  const armed = useArming(async () => {
    setRefused(false);
    try {
      await remove();
    } catch {
      setRefused(true);
    }
  });
  const removing = armed.stage === "working" || removal === "removing";
  return { armed, removing, failed: !removing && (refused || removal === "failing") };
}
