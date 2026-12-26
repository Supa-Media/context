/**
 * Opening the iOS editor at one comment: the guest's half. The host's is `host/useWantedThread.ts`, and the web
 * editor does the same with no bridge (`liveEditorWeb/LiveEditor.web.tsx`).
 *
 * The host may ask before the note's text is here, or while only its preview is, so the ask waits for a text that
 * holds the thread. Where the web view is as tall as its note, nothing in here can scroll: the guest says where the
 * comment is and the page scrolls to it. A note is still being laid out when it opens, so the place is sent again as
 * it settles, and never once the reader has touched the note. A touch before the text is here counts too: the app shows
 * its saved copy first, which a new comment isn't in, and the thread then opens without moving the page.
 */

import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { setActiveThread } from "../comments/extension";
import { PROTOCOL_VERSION, type ToHost } from "./protocol";

/** How long after opening a note's layout may still move the page to the comment. */
export const SETTLES_MS = 2500;
const THREAD_ID = /^[a-z0-9]{4,12}$/;
const markOf = (thread: string) => `<!--c:${thread}-->`;

export interface ThreadOpener {
  extension: Extension;
  /** Open `thread` once the text holds it; anything that isn't a thread's id drops the one asked for. */
  want: (thread: unknown, view: EditorView) => void;
}

export function threadOpener(post: (message: ToHost) => void, now: () => number = () => Date.now()): ThreadOpener {
  let wanted: string | null = null;
  let opened: { thread: string; until: number } | null = null;
  /** The reader has touched the note since the thread was asked for. */
  let reading = false;

  const tell = (view: EditorView) =>
    view.requestMeasure<number | null>({
      key: tell,
      read: () => {
        const at = opened === null ? -1 : view.state.doc.toString().indexOf(markOf(opened.thread));
        return at < 0 ? null : view.documentTop + view.lineBlockAt(at).top - view.scrollDOM.getBoundingClientRect().top;
      },
      write: (top) => {
        if (top !== null && Number.isFinite(top)) post({ v: PROTOCOL_VERSION, type: "thread-at", top });
      },
    });

  const open = (view: EditorView) => {
    if (wanted === null) return;
    const at = view.state.doc.toString().indexOf(markOf(wanted));
    if (at < 0) return;
    const thread = wanted;
    wanted = null;
    if (reading) {
      view.dispatch({ effects: setActiveThread.of(thread) });
      post({ v: PROTOCOL_VERSION, type: "thread-at", top: null });
      return;
    }
    opened = { thread, until: now() + SETTLES_MS };
    view.dispatch({ effects: [setActiveThread.of(thread), EditorView.scrollIntoView(at, { y: "center" })] });
    tell(view);
  };

  /** Anywhere in the editor, ahead of what was touched: the open thread is drawn beside the text, not in it. */
  const TOUCHES = ["touchstart", "mousedown", "wheel", "keydown"] as const;
  const touched = () => {
    opened = null;
    reading = true;
  };

  return {
    extension: [
      EditorView.updateListener.of((update) => {
        // Not from inside the update: whoever put the text in may have more to dispatch.
        if (update.docChanged && wanted !== null) queueMicrotask(() => open(update.view));
        if (opened !== null && (update.geometryChanged || update.docChanged)) {
          if (now() > opened.until) opened = null;
          else tell(update.view);
        }
      }),
      ViewPlugin.define((view) => {
        for (const type of TOUCHES) view.dom.addEventListener(type, touched, { capture: true, passive: true });
        return { destroy: () => TOUCHES.forEach((type) => view.dom.removeEventListener(type, touched, { capture: true })) };
      }),
    ],
    want: (thread, view) => {
      opened = null;
      reading = false;
      wanted = typeof thread === "string" && THREAD_ID.test(thread) ? thread : null;
      open(view);
    },
  };
}
