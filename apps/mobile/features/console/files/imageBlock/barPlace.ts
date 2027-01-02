/** Where a selected picture's bar goes. Split out of `./widget.ts`. */

interface Across {
  left: number;
  width: number;
}

/** The bar's distance from the picture's edges, inside it. */
const INSET = 8;
/** Clear of the side handle and the ring. */
const OUTSIDE = 16;
/** The height the size in the picture's corner takes, with its inset. */
const BADGE = 40;

/**
 * Never on the words above the picture, where it used to be drawn over them
 * (Dev, 2027-01-01), and never a change to the row's height.
 *
 * Along the top of the picture, inside it. A picture narrower than the bar has
 * it beside, on whichever side its row is empty. With no room there the bar
 * runs over the picture's edge, kept inside the row. A picture too short to
 * hold it has it under.
 */
export function barPlace(
  figure: Across & { height: number },
  row: Across,
  others: readonly Across[],
  bar: { width: number; height: number },
): { left: number; top: number } {
  const first = row.left - figure.left;
  const last = first + row.width - bar.width;
  const free = (left: number): boolean =>
    left >= first &&
    left <= last &&
    others.every((other) => {
      const start = other.left - figure.left;
      return start >= left + bar.width || start + other.width <= left;
    });
  if (figure.width < bar.width + 2 * INSET) {
    const beside = [figure.width + OUTSIDE, -OUTSIDE - bar.width].find(free);
    if (beside !== undefined) return { left: Math.round(beside), top: INSET };
  }
  return {
    left: Math.round(Math.max(first, Math.min(last, INSET))),
    top: figure.height >= bar.height + 2 * INSET ? INSET : Math.round(figure.height + OUTSIDE),
  };
}

/** A row outlives its bar, which is drawn again at every edit: the last bar's observer goes with it. */
const observers = new WeakMap<HTMLElement, ResizeObserver>();

/** Put the bar in its place, now and whenever a picture on the row, or the row, changes size. jsdom has no observer. */
export function keepBarPlaced(row: HTMLElement): void {
  observers.get(row)?.disconnect();
  const bar = row.querySelector<HTMLElement>(".cm-lp-image-bar");
  const figure = bar?.parentElement ?? null;
  if (bar === null || figure === null || typeof ResizeObserver === "undefined") return;
  const pictures = [...row.children];
  const place = (): void => {
    if (!bar.isConnected) return;
    const across = row.getBoundingClientRect();
    const own = figure.getBoundingClientRect();
    // The bar and the alt field are both as wide as the row lets them be, so this comes before the bar is measured.
    figure.style.setProperty("--image-row-width", `${across.width}px`);
    const size = bar.getBoundingClientRect();
    const others = pictures.filter((each) => each !== figure).map((each) => each.getBoundingClientRect());
    const { left, top } = barPlace(own, across, others, size);
    bar.style.left = `${left}px`;
    bar.style.top = `${top}px`;
    // A small picture's size shows whole or not at all, never as a strip under the bar.
    const badge = figure.querySelector<HTMLElement>(".cm-lp-image-badge");
    if (badge !== null) {
      const over = top < own.height && left < own.width && left + size.width > 0;
      badge.style.visibility = over && own.height - top - size.height < BADGE ? "hidden" : "";
    }
    // The alt field opens under the picture, and under the bar when that is there too.
    figure.style.setProperty("--image-row-left", `${across.left - own.left}px`);
    figure.style.setProperty("--image-bar-under", `${Math.max(0, top + size.height - own.height)}px`);
  };
  const observer = new ResizeObserver(place);
  for (const each of [row, ...pictures]) observer.observe(each);
  observers.set(row, observer);
}

/** How long, and how near, a second press still belongs to a double press. */
const DOUBLE_MS = 400;
const DOUBLE_PX = 24;
const picked = new WeakMap<HTMLElement, { x: number; y: number; at: number }>();

/** The press that selected a picture on `row`, which puts the bar under the pointer that made it. */
export function pickedAt(row: HTMLElement, event: MouseEvent): void {
  picked.set(row, { x: event.clientX, y: event.clientY, at: performance.now() });
}

/** Whether a press on the bar is the second half of a double press on the picture, and so was never meant for a button. */
export function isSecondPress(row: HTMLElement, event: MouseEvent): boolean {
  const first = picked.get(row);
  return (
    first !== undefined &&
    performance.now() - first.at < DOUBLE_MS &&
    Math.hypot(event.clientX - first.x, event.clientY - first.y) < DOUBLE_PX
  );
}
