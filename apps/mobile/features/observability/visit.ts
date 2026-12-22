import { Platform } from "react-native";
import { visitSourceOf, type VisitSource } from "@context/shared";

/**
 * Two facts about a page load, for the Usage page's "Where visits come from" and "Who's visiting" (Dev, 2026-12-22):
 * one word for where it came from, and whether anybody scrolled, tapped or typed. Web only: an app has neither a
 * referrer nor crawlers.
 */

/** Read when this module loads, before the first link push replaces the URL. */
const arrivedFrom: VisitSource | null =
  Platform.OS === "web" && typeof window !== "undefined" && typeof window.location?.href === "string" && typeof document !== "undefined"
    ? visitSourceOf(window.location.href, typeof document.referrer === "string" ? document.referrer : "")
    : null;

export function visitSource(): VisitSource | null {
  return arrivedFrom;
}

/**
 * What a person does and a page does not. `scroll` is left out because the browser sends it when a page restores its
 * own position, and `pointermove` because a page can open under a resting pointer.
 */
const TOUCHES = ["pointerdown", "touchstart", "wheel", "keydown"] as const;

/** Calls `report` once, on the first real touch; answers how to stop waiting for one. */
export function onFirstTouch(report: () => void): () => void {
  if (Platform.OS !== "web" || typeof window === "undefined" || typeof window.addEventListener !== "function") return () => {};
  const stop = () => {
    for (const name of TOUCHES) window.removeEventListener(name, touched, { capture: true });
  };
  const touched = (event: Event) => {
    // An event a script made is not a person.
    if (!event.isTrusted) return;
    stop();
    report();
  };
  for (const name of TOUCHES) window.addEventListener(name, touched, { capture: true, passive: true });
  return stop;
}
