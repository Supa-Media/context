/**
 * The Projects Board's and Lanes' head: the four filter loops under the title line ("Everything", "Mine", "Waiting on
 * me", "Done"), and the name a "New project" starts from. The Board and Lanes draw the loop the viewer picked; a card
 * that is not in it is not drawn. "Waiting on me" reads each project's own lifecycle, so it is judged on the card
 * (`BoardCard`'s `hideUnless`); the others read the card's own properties and status here.
 */

import type { FolderItem } from "../model";
import { ownersOf } from "../taskProps";
import { sameName, waitingOn, currentSteps, type LifecycleStep } from "./lifecycle";
import type { CardLifecycle } from "./CardSteps";

export type BoardLoop = "everything" | "mine" | "waiting" | "done";

export const BOARD_LOOPS: readonly { readonly loop: BoardLoop; readonly label: string }[] = [
  { loop: "everything", label: "Everything" },
  { loop: "mine", label: "Mine" },
  { loop: "waiting", label: "Waiting on me" },
  { loop: "done", label: "Done" },
];

/** The name a new project is started with; the page makes it unique in its folder (`planNewTask`). */
export const NEW_PROJECT_NAME = "Untitled project";

/** Whether `me` names somebody who is one of `people` (by name or handle, `sameName`). */
const includesMe = (people: readonly string[], me: readonly string[]): boolean => people.some((who) => me.some((name) => sameName(who, name)));

/**
 * Whether an item is in a loop that reads only its own properties and status. "Waiting on me" is always true here:
 * the card decides it from its lifecycle.
 */
export function inBoardLoop(loop: BoardLoop, item: Pick<FolderItem, "properties">, me: readonly string[], done: boolean): boolean {
  if (loop === "everything" || loop === "waiting") return true;
  if (loop === "done") return done;
  return includesMe(ownersOf(item.properties), me);
}

/** Whether a project's own lifecycle waits on the viewer: an open step still to be approved by them. */
export function waitsOnMe(steps: readonly LifecycleStep[], me: readonly string[]): boolean {
  return currentSteps(steps).some((step: LifecycleStep) => includesMe(waitingOn(step), me));
}

/** The card's test for "Waiting on me": its own lifecycle (not one above it) waits on the viewer. */
export function waitingOnMeCard(me: readonly string[]): (lifecycle: CardLifecycle | null) => boolean {
  return (lifecycle) => lifecycle !== null && lifecycle.own && waitsOnMe(lifecycle.steps, me);
}
