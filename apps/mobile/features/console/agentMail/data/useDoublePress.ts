import { useCallback, useRef } from "react";

/** Two presses this close are one double press. */
export const DOUBLE_MS = 400;

/** Whether this press on `key` is the second of a double press. */
export function useDoublePress(): (key: string) => boolean {
  const pressed = useRef({ key: "", at: 0 });
  return useCallback((key) => {
    const at = Date.now();
    const twice = pressed.current.key === key && at - pressed.current.at < DOUBLE_MS;
    pressed.current = { key, at };
    return twice;
  }, []);
}
