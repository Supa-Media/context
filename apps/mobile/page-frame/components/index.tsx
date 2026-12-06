/**
 * The components bundle of the page runtime (`components.js`), loaded beside
 * `frame.js` and used only while `pages.context-style` is on: the frame hands
 * it the parsed page and it draws it with the app's own components
 * (`PageApp.tsx`). Built by `scripts/build-page-frame.mjs`.
 */
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { PageApp } from "./PageApp";

const roots = new WeakMap<Element, Root>();

function draw(element: Element, page: unknown, options: { dark: boolean; open: Set<string>; me: string | null }) {
  let root = roots.get(element);
  if (!root) {
    element.textContent = ""; // the plain renderer's markup, if it drew here first
    root = createRoot(element);
    roots.set(element, root);
  }
  // Drawn at once, so the frame can map the words and measure the height right after.
  flushSync(() => {
    root.render(<PageApp page={page as never} dark={options.dark} open={options.open} me={options.me} width={window.innerWidth} />);
  });
}

function clear(element: Element) {
  const root = roots.get(element);
  if (root) {
    flushSync(() => root.unmount());
    roots.delete(element);
  }
}

(window as unknown as { __contextPageReact: unknown }).__contextPageReact = { draw, clear };
