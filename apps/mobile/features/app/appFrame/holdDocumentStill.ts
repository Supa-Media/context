import { Platform } from "react-native";

/**
 * Hold the document still for the length of a drag, and hand it back.
 *
 * **A pointer moving with the button down is a text selection, as far as a
 * browser is concerned, and that is what used to kill this gesture.**
 * react-native-web's responder system listens for `selectionchange` on the
 * document and terminates the current responder the moment the selection
 * becomes a real one — a non-empty string with a text node at either end
 * (`isSelectionValid`) — asking `onResponderTerminationRequest` first, which
 * defaults to yes. Mid-drag that is `onPanResponderTerminate`: the gesture
 * ends, and nothing says so except the column stopping under the pointer.
 *
 * It read as a one-directional handle. Dragging the seam **left** puts the
 * pointer over the tree's note names as soon as it gets ahead of the column,
 * so the browser starts selecting and the drag dies a few pixels in; dragging
 * **right** puts it over CodeMirror's editing host, where a selection begun
 * outside does not extend, so that direction never hit it. What was left
 * worked only when it was moved slowly enough to stay inside the 7pt handle,
 * which is the one strip on that side with no text in it.
 *
 * Refusing the termination request is what keeps the gesture (see the
 * responders in `resizers.tsx`). This is what keeps the page from painting a selection
 * across the tree underneath it, and keeps the resize cursor on the pointer
 * once it is past the handle. Returning the restore rather than a second
 * exported function keeps the pair impossible to mismatch.
 */
export function holdDocumentStill(): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  const { style } = document.body;
  /*
    Set through `setProperty` and in both spellings, because **Safari's CSSOM
    has no `userSelect` property at all**: `style.userSelect = "none"` is a
    silent no-op there, leaving the page as selectable as it was, and reading it
    back answers `undefined` rather than anything a test would notice. The
    WebKit run of `panels.spec.ts` is what says so, which is what that suite is
    for.
  */
  const held = [
    ["user-select", "none"],
    ["-webkit-user-select", "none"],
    ["cursor", "col-resize"],
  ] as const;
  const previous = held.map(([name]) => [name, style.getPropertyValue(name)] as const);
  for (const [name, value] of held) style.setProperty(name, value);
  /*
    Nothing clears an existing selection here, and the absence is deliberate:
    the browser collapses one on the press by itself — measured in Chromium, on
    a page that turns `user-select` off in the same handler this one does — and
    a `removeAllRanges` for the engines where that might not hold would be a
    line no test in this repository can fail on. What the gesture actually needs
    from the selection is in its responder, where it refuses to be terminated by one.
  */
  return () => {
    for (const [name, value] of previous) {
      if (value === "") style.removeProperty(name);
      else style.setProperty(name, value);
    }
  };
}
