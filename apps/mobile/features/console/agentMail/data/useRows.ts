import { useDeferredValue } from "react";

/** More rows than a tall screen shows of either list. */
export const FIRST_ROWS = 20;

/** How many of a list's rows to draw: those a screen shows with the press that opened it, the rest straight after. */
export function useRows(): number {
  return useDeferredValue(Infinity, FIRST_ROWS);
}
