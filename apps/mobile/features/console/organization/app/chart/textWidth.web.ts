import { fonts, pointerType } from "../../../../design/tokens";

const known = new Map<string, number>();
let ruler: CanvasRenderingContext2D | null | undefined;

/** How wide words are drawn at the interface size, measured in the app's own font and remembered. */
export function textWidth(text: string, weight: 400 | 500 | 600): number {
  if (ruler === undefined) ruler = typeof CanvasRenderingContext2D === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (ruler === null) return text.length * pointerType.ui * 0.56;
  const key = `${weight}${text}`;
  const was = known.get(key);
  if (was !== undefined) return was;
  ruler.font = `${weight} ${pointerType.ui}px ${fonts.body ?? "sans-serif"}`;
  const { width } = ruler.measureText(text);
  known.set(key, width);
  return width;
}

/** Calls `again` once the app's own font has arrived and widths taken before it are wrong; answers how to stop waiting. */
export function whenFontArrives(again: () => void): () => void {
  let on = true;
  // Absent under jsdom.
  void (document as Partial<Pick<Document, "fonts">>).fonts?.ready.then(() => {
    if (!on) return;
    known.clear();
    again();
  });
  return () => {
    on = false;
  };
}
