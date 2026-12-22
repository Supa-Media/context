import { useEffect } from "react";
import { STEPS_BACK as MARK } from "./typingDimMark";

export const STEPS_BACK = MARK;

/** How long after the last key the rest of the window comes back by itself. */
export const TYPING_RESTS_MS = 4_000;

/**
 * While somebody types in a note, everything round the page steps back: the file tree, the tabs, the rail and the bar
 * over the note (Quiet, approved by the owner on 2026-12-22). It comes back the moment the pointer moves, the caret
 * leaves the note, or the typing stops for a few seconds.
 *
 * One attribute on `<html>`, so nothing re-renders on a keystroke; the rule that reads it is in the editor's own sheet
 * (`liveEditorWeb/stylesheet.ts`), which is there whenever there is a note to type in. Heard from the DOM's `input`
 * event rather than the editor's changes, because a collaborator's words and Tex's are changes too and neither is this
 * person typing.
 */
export function useTypingDim(): void {
  useEffect(() => {
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const back = () => {
      clearTimeout(timer);
      root.removeAttribute(TYPING);
    };
    const typed = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest(".cm-content") === null) return;
      root.setAttribute(TYPING, "");
      clearTimeout(timer);
      timer = setTimeout(back, TYPING_RESTS_MS);
    };
    const left = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.closest(".cm-content") !== null) back();
    };
    document.addEventListener("input", typed, true);
    document.addEventListener("pointermove", back, { passive: true });
    document.addEventListener("pointerdown", back, { passive: true });
    document.addEventListener("focusout", left);
    return () => {
      document.removeEventListener("input", typed, true);
      document.removeEventListener("pointermove", back);
      document.removeEventListener("pointerdown", back);
      document.removeEventListener("focusout", left);
      back();
    };
  }, []);
}

const TYPING = "data-typing";
