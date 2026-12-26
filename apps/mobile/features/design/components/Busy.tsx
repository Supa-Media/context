import { useReducedMotion } from "../useReducedMotion";
import { HashLoader } from "./HashLoader";

/**
 * Something small is being done: the # writing itself, inside a button or before a few words such as "Sending…"
 * (Dev, 2026-12-24, in place of every spinner). A page or a list that waits draws `Loading`, which has words of its
 * own. Decorative: the words beside it, or the button's own label, say what is happening.
 */
export function Busy({ size = 16, color, testID }: { size?: number; /** Only on a filled button, whose words are not ink. */ color?: string; testID?: string }) {
  const reduced = useReducedMotion();
  return <HashLoader size={size} still={reduced} {...(color === undefined ? {} : { color })} testID={testID} />;
}
