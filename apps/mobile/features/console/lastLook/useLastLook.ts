import type { OnScreen } from "./lastLook";

/** A phone's system keeps its own picture of the app. */
export function useLastLook(_screen: Omit<OnScreen, "aside">): void {}
