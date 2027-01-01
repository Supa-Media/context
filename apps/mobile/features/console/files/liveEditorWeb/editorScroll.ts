/** Put a remembered scroll offset back once the web editor is mounted on the note, and keep it as it scrolls (SUPA-527). */

import type { EditorView } from "@codemirror/view";

export function rememberEditorScroll(
  current: EditorView,
  memory: { read(): number; keep(y: number): void; release?(): void },
): () => void {
  const dom = current.scrollDOM;
  const y = memory.read();
  const onScroll = () => memory.keep(dom.scrollTop);
  dom.addEventListener("scroll", onScroll, { passive: true });
  let frame = 0;
  const restore = () => {
    frame = 0;
    dom.scrollTop = y;
    // The one desktop restore is done: later scrolls are the reader's and the hook must keep them, not drop them as
    // layout drift (the hook's pending guard is only for the phone settle watcher).
    memory.release?.();
  };
  if (y > 0) {
    if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(restore);
    else restore();
  }
  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    dom.removeEventListener("scroll", onScroll);
  };
}
