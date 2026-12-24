import { useCallback, useInsertionEffect, useRef } from "react";

/** The same function for as long as the component lives, doing what the newest one does: a memoized row is given this. */
export function useSteady<Args extends unknown[], Result>(newest: (...args: Args) => Result): (...args: Args) => Result {
  const held = useRef(newest);
  useInsertionEffect(() => {
    held.current = newest;
  });
  return useCallback((...args: Args) => held.current(...args), []);
}
