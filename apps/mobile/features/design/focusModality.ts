/**
 * Whether the focus that just happened came from the keyboard.
 *
 * The browser answers this with `:focus-visible`, which RN-Web does not surface
 * to JS, so `FocusRing` used to draw on every focus, and a mouse press on a row
 * left a teal ring around it (Dev2, 2026-09-28). This keeps the same heuristic
 * the browser does: the last input decides. A key pressed means keyboard; a
 * pointer pressed means not. Listeners are on the capture phase of the
 * document, so they see the input before the focus it causes.
 *
 * With no input seen yet it answers no: focus a page moves on its own at load
 * draws no ring, so a page never opens with a box around its first button (the
 * main grade, 2026-12-15). The first key pressed turns it on, so a keyboard
 * user's Tab still shows the ring. Off the web there is no pointer to exclude,
 * and the answer is always yes.
 */

let keyboard = false;
let listening = false;

function listen(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener("keydown", () => (keyboard = true), true);
  document.addEventListener("mousedown", () => (keyboard = false), true);
  document.addEventListener("pointerdown", () => (keyboard = false), true);
  document.addEventListener("touchstart", () => (keyboard = false), true);
}

listen();

export function focusFromKeyboard(): boolean {
  if (typeof document === "undefined") return true;
  listen();
  return keyboard;
}
