/** Put a remembered scroll offset back once the web editor is mounted on the note, and keep it as it scrolls (SUPA-527). */

import type { EditorView } from "@codemirror/view";

export function rememberEditorScroll(current: EditorView, memory: { read(): number; keep(y: number): void }): () => void {
  const dom = current.scrollDOM;
  const y = memory.read();
  const onScroll = () => memory.keep(dom.scrollTop);
  dom.addEventListener("scroll", onScroll, { passive: true });
  let frame = 0;
  if (y > 0 && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(() => void (dom.scrollTop = y));
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    dom.removeEventListener("scroll", onScroll);
  };
}
