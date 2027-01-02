/** The card drawn where an image has no picture to show. Split out of `./widget.ts`. */

import { imageOffIcon } from "./icons";

/** What an image with no picture says, by why it has none (`drawMissing`). */
const MISSING_TITLE = {
  missing: "Image not found",
  failed: "Couldn't load this image",
  unhosted: "Image not shown here",
} as const;

/**
 * An image that has no picture to show, drawn as a small image-sized card in
 * its place rather than the browser's broken-image glyph over a line of
 * storage words (Dev, 2026-11-03). The note keeps its shape, the file's name
 * says which image it was, and the card offers the one thing worth doing:
 * Replace for a writer when there is nothing there, Try again for anyone
 * when the read failed. Selecting, moving and removing still work on the
 * figure around it.
 */
export function drawMissing(
  figure: HTMLElement,
  kind: keyof typeof MISSING_TITLE,
  target: string,
  act: { retry?: () => Promise<void>; replace?: () => void },
): void {
  figure.querySelector(".cm-lp-image-gone")?.remove();
  figure.classList.add("cm-lp-image-unloaded");
  const title = MISSING_TITLE[kind];
  const name = target.slice(target.lastIndexOf("/") + 1);
  const card = document.createElement("div");
  card.className = "cm-lp-image-gone";
  card.setAttribute("role", "img");
  card.setAttribute("aria-label", `${title}: ${name}`);
  card.append(imageOffIcon());
  const heading = document.createElement("span");
  heading.className = "cm-lp-image-gone-title";
  heading.textContent = title;
  const file = document.createElement("span");
  file.className = "cm-lp-image-gone-name";
  file.textContent = name;
  file.title = target;
  card.append(heading, file);
  const action =
    kind === "failed" && act.retry !== undefined
      ? { label: "Try again", run: (button: HTMLButtonElement) => {
          button.disabled = true;
          button.textContent = "Loading";
          void act.retry?.();
        } }
      : kind === "missing" && act.replace !== undefined
        ? { label: "Replace", run: act.replace }
        : null;
  if (action !== null) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-lp-image-gone-action";
    button.textContent = action.label;
    // Its own press: the figure's pointerdown would otherwise take it as a select or a drag.
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      action.run(button);
    });
    button.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      action.run(button);
    });
    card.append(button);
  }
  figure.append(card);
}
