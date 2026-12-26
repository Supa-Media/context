import { makeMutable } from "react-native-reanimated";

/**
 * Set while the finger down on a note is moving the note's own thing sideways, a wide table or a selection, so the
 * page stays where it is. The app's editor is a web view, which is the only one that can tell (`sidewaysTouch.ts`), and
 * the swipe is read on the gesture thread, which is why this is a shared value and not state. Each new touch clears it.
 */
export const swipeHold = makeMutable(false);

export function holdSwipe(): void {
  swipeHold.value = true;
}
