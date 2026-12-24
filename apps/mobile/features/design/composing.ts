/**
 * Whether a key press belongs to an input method rather than to the app.
 *
 * Somebody writing Japanese, Chinese or Korean presses Enter to pick a word and Escape to drop one, and neither is a
 * send or a close. Chromium and Firefox say so with `isComposing`. WebKit ends the composition before it sends the
 * key, so in Safari and in the Mac app `isComposing` is already false on that Enter and only the old
 * `keyCode === 229` still says whose key it was. A handler that reads one of the two is wrong in one of the engines.
 *
 * Takes a React Native key event's `nativeEvent` too, whose type names neither field: on the web it is the DOM's own
 * event, and on a phone both are absent and the answer is no.
 */
export function isComposing(event: object): boolean {
  const key = event as { isComposing?: boolean; keyCode?: number };
  return key.isComposing === true || key.keyCode === 229;
}
