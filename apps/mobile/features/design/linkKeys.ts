/**
 * Enter opens a link, on the web.
 *
 * react-native-web leaves Enter on `role="link"` to the browser, and the
 * browser opens only a link with an address (`href`). Ours press a function, so
 * a row or a word drawn as a link took the focus and then ignored Enter. One
 * listener covers every one of them, so a new link cannot forget it.
 *
 * It hears the key on the link itself: a menu that takes the keyboard first (it
 * stops the event on the way down) keeps it, and Enter on a button inside a
 * link row is that button's own.
 */

const NAMED = '[role="link"]:not([href]):not([aria-disabled="true"])';

function press(event: KeyboardEvent): void {
  if (event.key !== "Enter" || event.repeat || event.defaultPrevented) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  (event.currentTarget as HTMLElement).click();
}

let listening = false;

export function listenForLinkKeys(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener(
    "keydown",
    (event) => {
      const link = event.target;
      if (event.key === "Enter" && link instanceof HTMLElement && link.matches(NAMED)) link.addEventListener("keydown", press, { once: true });
    },
    true,
  );
}
