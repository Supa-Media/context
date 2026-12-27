/**
 * What a menu on the web does with the press that closes it, and with the
 * focus it was opened from (`Menu.web.tsx`). Plain DOM, so both of the menu's
 * presentations share one answer.
 */

/** A finger's click follows its lift at once; one later than this is another press. */
const CLICK_FOLLOWS_MS = 500;

let letGo: (() => void) | null = null;

/**
 * Take the rest of a press that has just closed a menu, so its click does not
 * also reach what is under it.
 *
 * A menu closes when a press goes down and a button acts when the press comes
 * up, so without this the control that opened a menu closes it and opens it
 * again in one press, and a tap that only meant "close this" deletes, opens or
 * picks whatever it landed on.
 *
 * It holds exactly one press. A press with no click (it scrolled, or was
 * cancelled), a key, or the next press lets go, so no later click is lost.
 *
 * `whole` also keeps the press from moving the caret or the focus, for a phone,
 * where a tap that lands in a text field brings the keyboard up.
 */
export function takePress(press: Event, whole: boolean): void {
  letGo?.();
  // A press is one `pointerdown` and then one `mousedown`; a second `mousedown` is the next press.
  let isDown = press.type === "mousedown";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const onDown = (event: Event) => {
    if (event === press) return;
    if (isDown) return release();
    isDown = true;
    if (whole) stop(event);
  };
  const onClick = (event: Event) => {
    release();
    stop(event);
  };
  const onUp = () => {
    timer = setTimeout(release, CLICK_FOLLOWS_MS);
  };
  const release = () => {
    clearTimeout(timer);
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("pointerup", onUp, true);
    document.removeEventListener("pointerdown", release, true);
    document.removeEventListener("pointercancel", release, true);
    document.removeEventListener("keydown", release, true);
    if (letGo === release) letGo = null;
  };
  letGo = release;
  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("pointerup", onUp, true);
  document.addEventListener("pointerdown", release, true);
  document.addEventListener("pointercancel", release, true);
  document.addEventListener("keydown", release, true);
}

/**
 * The main button or a finger, and not on another menu's rows. A right press
 * opens a menu of its own and sends no click, and a press on a menu is a choice.
 */
export function mayTake(event: Event): boolean {
  if (((event as MouseEvent).button ?? 0) !== 0) return false;
  return !(event.target instanceof Element && event.target.closest('[role="menu"]') !== null);
}

/** Whether a press landed on the button a menu opened from. A menu opened at a point has no button. */
export function isOnAnchor(event: Event, anchor: { x: number; y: number; width?: number; height?: number } | undefined): boolean {
  if (anchor?.width === undefined || anchor.height === undefined) return false;
  const { clientX, clientY } = event as MouseEvent;
  return clientX >= anchor.x && clientX <= anchor.x + anchor.width && clientY >= anchor.y && clientY <= anchor.y + anchor.height;
}

/**
 * The control that has the focus as a menu opens. Never a text field or the
 * note itself: those place their own caret, and on a phone focusing one again
 * would bring the keyboard back.
 */
export function focusedControl(): HTMLElement | null {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || at === document.body) return null;
  return at.matches("input, textarea, select, iframe") || at.isContentEditable ? null : at;
}

/**
 * Give the focus back to that control as the menu goes, when the menu had taken
 * it or nothing has it. Focus that a choice has already moved is left alone.
 */
export function giveFocusBack(control: HTMLElement | null, menus: readonly (HTMLElement | null)[]): void {
  if (control === null || !control.isConnected) return;
  const at = document.activeElement;
  const lost = at === null || at === document.body || menus.some((menu) => menu?.contains(at) === true);
  if (lost) control.focus({ preventScroll: true });
}

/**
 * Tab inside a phone-width menu, for a keyboard joined to a narrow window: to
 * the next of its rows, or the one before, and round at the ends. The browser's
 * own Tab goes to the page behind, because the menu is drawn after all of it.
 */
export function tabWithin(menu: HTMLElement | null, back: boolean): void {
  const stops = [...(menu?.querySelectorAll<HTMLElement>('[tabindex="0"], button, a[href], input') ?? [])];
  if (stops.length === 0) return;
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const next = at === -1 ? (back ? stops.length - 1 : 0) : (at + (back ? -1 : 1) + stops.length) % stops.length;
  stops[next]!.focus();
}
