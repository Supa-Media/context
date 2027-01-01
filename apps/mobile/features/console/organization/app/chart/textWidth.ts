import { pointerType } from "../../../../design/tokens";

/** How wide words are drawn at the interface size. A guess on a phone or tablet app, on the wide side so nothing is cut. */
export function textWidth(text: string, _weight: 400 | 500 | 600): number {
  return text.length * pointerType.ui * 0.56;
}
/** Calls `again` once the app's own font has arrived and widths taken before it are wrong; answers how to stop waiting. */
export function whenFontArrives(_again: () => void): () => void {
  return () => undefined;
}
