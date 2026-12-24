import { useRef, useState } from "react";
import { useArming, type Arming } from "../useArming";

/** In place of a row's detail while its removal is on its way. */
export const REMOVING = "Removing…";
/** A removal that did not get through: said until one does, because the app or Mac may still be connected. */
export const REMOVAL_FAILED = "Couldn't remove it yet, so it may still have access. Try again.";
/** How long a press waits for the server before it counts as not having got through. An answer normally takes under a second. */
export const ANSWER_MS = 5_000;

/**
 * Remove on a connected app or a Mac: two presses, and what became of them.
 *
 * `removal` is the server's own word for where it stands, so a failure is still said after leaving the page and
 * coming back. A press that never reached the server is known only here. The row goes when the connection has really
 * ended, never on the press.
 *
 * With the connection down a press is not refused: Convex holds it, unsent, for as long as the page is open
 * (`features/offline/serverLink.ts`), and closing the page loses it. So no answer in `ANSWER_MS` is said as a failure,
 * and the button works again. Should the held press get through after all, the row follows the server; a second press
 * beside it is safe, the server keeps one removal a connection.
 */
export function useRemoval(remove: () => Promise<unknown>, removal: "removing" | "failing" | undefined): { armed: Arming; removing: boolean; failed: boolean } {
  const [refused, setRefused] = useState(false);
  const latest = useRef(0);
  const armed = useArming(() => {
    const press = ++latest.current;
    // An older press failing says nothing about the one after it.
    const notThrough = () => {
      if (latest.current === press) setRefused(true);
    };
    setRefused(false);
    return new Promise<void>((release) => {
      const timer = setTimeout(() => {
        notThrough();
        release();
      }, ANSWER_MS);
      void (async () => remove())()
        .then(() => setRefused(false), notThrough)
        .finally(() => {
          clearTimeout(timer);
          release();
        });
    });
  });
  const removing = armed.stage === "working" || removal === "removing";
  return { armed, removing, failed: !removing && (refused || removal === "failing") };
}
