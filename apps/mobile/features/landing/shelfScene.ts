import { homeColors as C } from "../design/tokens/landingColors";
import { homeOpening as opening } from "../design/tokens/motion";
import { TEX_BOARD, iconInk, texInk } from "./shelfInk";

/**
 * Where the homepage's drawings stand (`ShelfPage.web`), and the opening that
 * puts them there: one tangle with the drawings flying about it settles, in
 * under two seconds, into Tex on a shelf with everything lined up.
 *
 * The words, pictures and forms are the page's own markup and are readable
 * without any of this. It lays out again when the window changes size, and
 * scrolling moves nothing.
 */

const SVG = "http://www.w3.org/2000/svg";
/** The widest a phone's layout goes; `shelfCss.ts` changes at the same width. */
export const PHONE_MAX = 760;
/** The widest a tablet's layout goes: the narrow pictures and the drawings that fit beside them. */
export const TABLET_MAX = 1000;
/** Drawings keep to this much of a very wide screen. */
const SPREAD_MAX = 1600;

/** Heights where a crop of the note's picture falls between two lines, as a part of its width; the last is all of it. */
export const NOTE_CUTS = [0.112, 0.2666, 0.3245, 0.389, 0.4601, 0.5135, 0.5579, 0.6221] as const;
/** The phone's note, shown whole: its height as a part of its width. */
export const PHONE_NOTE = 1.4402;

/** The tallest crop of the note, `width` wide, that fits in `height` and ends between two lines. */
export function noteHeight(width: number, height: number): number {
  return width * (NOTE_CUTS.filter((cut) => cut * width <= height).pop() ?? height / width);
}

/** The opening's own delay, so the first frame is the tangle. */
const OPENING_WAIT_MS = 40;
/** How long the page waits for its typefaces before it draws without them. */
const FACES_WAIT_MS = 700;

/** The same numbers every visit, so a shelf looks the same on each. */
function dice(seed: number): () => number {
  let at = seed;
  return () => (at = (at * 16807) % 2147483647) / 2147483647;
}

type Stood = readonly [name: string, fill: string];
type Placed = readonly [name: string, across: number, size: number, fill: string];

const LEFT_TOP: readonly Stood[] = [["mug", C.yellow], ["book", C.wash], ["calendar", C.paper]];
const RIGHT_TOP: readonly Stood[] = [["lightbulb", C.yellow], ["plant", C.wash]];
const LEFT_LOW: readonly Stood[] = [["camera", C.wash], ["receipt", C.paper], ["house", C.yellow]];
const RIGHT_LOW: readonly Stood[] = [["mic", C.paper], ["flower", C.yellow], ["globe", C.wash]];

/** Who stands beside Tex at the foot of the page. */
export function footRow(width: number): readonly Placed[] {
  if (width <= PHONE_MAX) return [["laptop", 0.15, 0.42, C.wash], ["plant", 0.87, 0.46, C.yellow]];
  if (width < TABLET_MAX) {
    return [["house", 0.12, 0.55, C.yellow], ["laptop", 0.32, 0.42, C.paper], ["mug", 0.68, 0.34, C.yellow], ["tree", 0.88, 0.66, C.wash]];
  }
  if (width < 1500) {
    return [["house", 0.1, 0.58, C.yellow], ["laptop", 0.3, 0.46, C.paper], ["mug", 0.67, 0.36, C.yellow], ["tree", 0.88, 0.7, C.wash]];
  }
  return [
    ["house", 0.08, 0.6, C.yellow],
    ["tree", 0.215, 0.7, C.wash],
    ["laptop", 0.36, 0.46, C.paper],
    ["mug", 0.64, 0.36, C.yellow],
    ["book", 0.775, 0.46, C.paper],
    ["tree", 0.91, 0.7, C.wash],
  ];
}

interface Spot {
  x: number;
  y: number;
  size: number;
}

/** Draw the page's shelves, play the opening when `open`, and keep up with the window. Returns the tidy-up. */
/** The window's own width, scrollbar and all, as the style sheet's media queries see it. */
const isPhone = () => window.innerWidth <= PHONE_MAX;
const isTablet = () => window.innerWidth <= TABLET_MAX;

export function playShelves(page: HTMLElement, { open }: { open: boolean }): () => void {
  const find = <T extends HTMLElement>(name: string) => page.querySelector<T>(name)!;
  const one = find(".sp-one");
  const back = find(".sp-one .sp-back");
  const front = find(".sp-one .sp-front");
  // On a phone these are as tall as their words, and their shelves stand on their feet.
  const scenes = [find(".sp-two"), find(".sp-three")];
  const heights = () => scenes.map((section) => section.offsetHeight).join();
  let roll = dice(5);
  let flying: SVGElement[] = [];
  let tex: SVGElement | null = null;
  let texAt: Spot = { x: 0, y: 0, size: 0 };
  let playing = false;
  let facesLate = false;
  let laid = { width: 0, height: 0, sections: "" };
  let frame = 0;

  const svg = (host: HTMLElement, name: string, style: string, markup: string): SVGElement => {
    const el = document.createElementNS(SVG, "svg");
    el.setAttribute("class", name);
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = style;
    el.innerHTML = markup;
    host.append(el);
    return el;
  };
  const board = (host: HTMLElement, markup: string, left: number, top: number, size: number, view: number) => {
    const rough = view > 100 ? "sp-rough-tex" : "sp-rough";
    const style = `left:${left}px;top:${top}px;width:${size}px;height:${size}px`;
    const el = svg(host, "sp-ink", style, `<g filter="url(#${rough})">${markup}</g>`);
    el.setAttribute("viewBox", `0 0 ${view} ${view}`);
    return el;
  };
  /** Stand a drawing on the line at `y`, its middle at `x`. */
  const stand = (
    host: HTMLElement,
    name: string,
    x: number,
    y: number,
    size: number,
    look: { fill: string; ground: string; ink?: string; width?: number },
  ) => {
    const { markup, box } = iconInk(name, {
      fill: look.fill,
      ground: look.ground,
      ink: look.ink ?? C.blue,
      width: look.width ?? Math.max(5, Math.min(9, 850 / size)),
    });
    const left = x - (((box.left + box.right) / 2) * size) / 100;
    return board(host, markup, left, y - ((box.bottom + 3) * size) / 100, size, 100);
  };
  /** A brush line the width of the page, for things to stand on. */
  const shelf = (host: HTMLElement, y: number, width: number, thick: number, ink: string = C.blue) => {
    const long = width + 20;
    const steps = Math.ceil(long / 90);
    let d = "M0 10";
    for (let i = 1; i <= steps; i++) d += ` L${(long * i) / steps} ${10 + (roll() - 0.5) * 4}`;
    const style = `left:-10px;top:${y - 10}px;width:${long}px;height:20px`;
    svg(host, "sp-ink sp-shelf", style, `<path pathLength="1" d="${d}" stroke="${ink}" stroke-width="${thick}"/>`);
  };
  const tape = (host: HTMLElement, across: string, top: number, turn: number) => {
    const edge = (x: number) => Array.from({ length: 6 }, (_, i) => `${x + (roll() - 0.5) * 5} ${(32 * i) / 5}`);
    const d = `M${[...edge(2), ...edge(110).reverse()].join("L")}Z`;
    const style = `left:${across};top:${top}px;transform:translateX(-50%) rotate(${turn}deg)`;
    svg(host, "sp-tape", style, `<path d="${d}" fill="${C.tape}" opacity=".93"/>`);
  };
  /** Give a section a torn top edge. */
  const tear = (section: HTMLElement) => {
    const width = section.offsetWidth;
    const edge: string[] = [];
    let y = 12;
    for (let x = 0; x <= width + 14; x += 7) {
      y = Math.max(1, Math.min(25, y + (roll() - 0.5) * 9));
      edge.push(`${x}px ${y.toFixed(1)}px`);
    }
    section.style.clipPath = `polygon(${edge.join(",")},100% 100%,0 100%)`;
  };

  /** The first screen: two shelves about the note. A phone has one, over the note. */
  const layOpening = (width: number, phone: boolean) => {
    one.style.height = "";
    const from = one.getBoundingClientRect().top;
    const top = find(".sp-one .sp-sign").getBoundingClientRect().bottom - from;
    const place = (floor: number, note: number, height: number) => {
      one.style.setProperty("--floor", `${floor}px`);
      one.style.setProperty("--note", `${note}px`);
      one.style.setProperty("--note-high", `${height}px`);
    };
    if (phone) {
      const note = Math.min(330, width - 40);
      const high = note * PHONE_NOTE;
      const tall = Math.max(page.clientHeight, Math.round(top + high + 216));
      one.style.height = `${tall}px`;
      const low = tall - 46;
      const upper = low - high - 20;
      place(46, note, high);
      shelf(back, upper, width, 7);
      shelf(back, low, width, 7);
      const size = Math.min(122, (upper - top) * 0.74);
      flying.push(stand(back, "mug", width * 0.17, upper - 3, size, { fill: C.yellow, ground: C.paper }));
      flying.push(stand(back, "plant", width * 0.84, upper - 3, size, { fill: C.wash, ground: C.paper }));
      texAt = { x: width * 0.5, y: upper - 3, size: size * 1.3 };
      return;
    }
    const spread = Math.min(width, SPREAD_MAX);
    const inset = (width - spread) / 2;
    const low = one.offsetHeight - 64;
    const upper = low - Math.min((low - top) * 0.5, width * 0.17 + 50);
    const note = Math.min(640, width * (isTablet() ? 0.5 : 0.4), (low - top - 30) / 0.45);
    place(64, note, noteHeight(note, low - top - 44));
    shelf(back, upper, width, 9);
    shelf(back, low, width, 9);
    const side = (spread - note) / 2 - 22;
    const across = side < 330 ? 2 : 3;
    const cell = side / across;
    const size = Math.min((low - upper) * 0.88, cell);
    const row = (things: readonly Stood[], y: number, left: boolean, skip = 0) => {
      things.slice(0, across - skip).forEach(([name, fill], i) => {
        const at = cell * (i + skip + 0.5);
        const x = left ? inset + at + 6 : width - inset - side + at - 6;
        flying.push(stand(back, name, x, y - 4, size * (0.86 + 0.16 * roll()), { fill, ground: C.paper }));
      });
    };
    row(LEFT_TOP, upper, true);
    // Tex has the first place on this shelf.
    row(RIGHT_TOP, upper, false, 1);
    row(LEFT_LOW, low, true);
    row(RIGHT_LOW, low, false);
    texAt = { x: width - inset - side + cell * 0.5, y: upper - 3, size: size * 1.42 };
  };

  const layMeetings = (width: number, phone: boolean, x: (part: number) => number) => {
    const section = find(".sp-two");
    const art = find(".sp-two .sp-art");
    const high = section.offsetHeight;
    const floor = high - (phone ? 70 : 84);
    const white = { ink: C.paper, ground: C.blue };
    shelf(art, floor, width, phone ? 7 : 10, C.paper);
    if (phone) {
      if (width < 480) stand(art, "moon", width - 62, 150, 96, { ...white, fill: "none" });
      stand(art, "mic", width * 0.12, floor - 3, 110, { ...white, fill: "none" });
      stand(art, "mug", width * 0.91, floor - 3, 84, { ...white, fill: C.yellow });
      return;
    }
    const unit = Math.min(width / 1440, high / 900);
    stand(art, "moon", x(0.9), high * (isTablet() ? 0.14 : 0.27), 210 * unit, { ...white, fill: C.yellow, width: 6 });
    stand(art, "mic", x(0.13), floor - 4, 330 * unit, { ...white, fill: "none", width: 5.5 });
    stand(art, "mug", x(0.27), floor - 4, 170 * unit, { ...white, fill: C.yellow });
    stand(art, "notebook", x(0.41), floor - 4, 230 * unit, { ...white, fill: "none", width: 6 });
    if (!isTablet()) stand(art, "sparkle", x(0.965), high * 0.44, 48 * unit, { ...white, fill: "none", width: 9 });
    if (width > 1200) {
      stand(art, "mug", x(0.94), floor - 4, 150 * unit, { ...white, fill: "none" });
      stand(art, "sparkle", x(0.6), high * 0.22, 70 * unit, { ...white, fill: "none", width: 8 });
    }
  };

  const laySheets = (width: number, phone: boolean, x: (part: number) => number) => {
    const art = find(".sp-three .sp-art");
    const high = find(".sp-three").offsetHeight;
    const floor = high - (phone ? 70 : 84);
    const look = { fill: C.paper, ground: C.yellow };
    shelf(art, floor, width, phone ? 7 : 10);
    if (phone) {
      const size = Math.min(130, width * 0.3);
      stand(art, "piggy", width * 0.18, floor - 3, size, look);
      stand(art, "receipt", width * 0.5, floor - 3, size, look);
      stand(art, "coin", width * 0.82, floor - 3, size, look);
      return;
    }
    const unit = Math.min(width / 1440, high / 900);
    stand(art, "piggy", x(0.1), floor - 4, 250 * unit, { ...look, width: 6 });
    stand(art, "receipt", x(0.262), floor - 4, 250 * unit, { ...look, width: 6.5 });
    stand(art, "sun", x(0.93), high * 0.21, 170 * unit, { ...look, width: 6.5 });
  };

  const layFoot = (width: number, phone: boolean, x: (part: number) => number) => {
    const art = find(".sp-four .sp-art");
    const high = art.offsetHeight;
    const floor = high - (phone ? 26 : 40);
    shelf(art, floor, width, phone ? 7 : 10);
    const size = high * 0.82;
    board(art, texInk(4, { limbs: 1, eyes: 1, weight: 1.25 }), width / 2 - size / 2, floor - size * 0.985, size, TEX_BOARD);
    for (const [name, at, part, fill] of footRow(window.innerWidth)) stand(art, name, x(at), floor - 4, high * part, { fill, ground: C.paper });
  };

  const clear = () => page.querySelectorAll(".sp-ink, .sp-tape").forEach((el) => el.remove());

  const lay = () => {
    clear();
    roll = dice(5);
    flying = [];
    const width = page.clientWidth;
    laid = { width, height: page.clientHeight, sections: heights() };
    const phone = isPhone();
    const spread = Math.min(width, SPREAD_MAX);
    const x = (part: number) => (width - spread) / 2 + spread * part;
    layOpening(width, phone);
    tex = svg(front, "sp-ink", "", "");
    tex.setAttribute("viewBox", `0 0 ${TEX_BOARD} ${TEX_BOARD}`);
    layMeetings(width, phone, x);
    laySheets(width, phone, x);
    layFoot(width, phone, x);
    tape(find(".sp-three .sp-ui"), isTablet() ? "66%" : "50%", phone ? -25 : -17, -2);
    tape(find(".sp-two .sp-ui"), "50%", -17, -3);
    tape(find(".sp-four .sp-ui"), "50%", phone ? -22 : -17, -2);
    for (const name of [".sp-two", ".sp-three", ".sp-four"]) tear(find(name));
  };

  /** Tex on the way from the tangle over the whole page (0) to its place on the shelf (1). */
  const placeTex = (along: number) => {
    if (tex === null) return;
    const width = page.clientWidth;
    const high = Math.min(page.clientHeight, one.offsetHeight);
    const at = along < 0.5 ? 2 * along * along : 1 - (-2 * along + 2) ** 2 / 2;
    const start = Math.max(width, high) * 1.12;
    const size = start + (texAt.size - start) * at;
    const x = width / 2 + (texAt.x - width / 2) * at;
    const foot = (high + start) / 2 + (texAt.y - (high + start) / 2) * at;
    tex.style.cssText = `left:${x - size / 2}px;top:${foot - size * 0.985}px;width:${size}px;height:${size}px`;
    const ink = texInk(100 - 96 * at, {
      weight: 0.34 + 1.06 * at * at,
      limbs: Math.max(0, (at - 0.85) / 0.15),
      eyes: Math.max(0, (at - 0.7) / 0.3),
    });
    // The brush edge is dear to draw at the tangle's size, so it comes in at the end.
    tex.innerHTML = at > 0.88 ? `<g filter="url(#sp-rough-tex)">${ink}</g>` : ink;
  };

  /** End the opening, or stand Tex up after a new layout. */
  const settle = () => {
    playing = false;
    // Words that come back later, like the line beside the form, do not fade in again.
    page.dataset.opening = "done";
    cancelAnimationFrame(frame);
    // The words' faces came while things were flying, so the shelves were measured without them.
    if (facesLate) {
      facesLate = false;
      lay();
    }
    placeTex(1);
    if (typeof one.getAnimations === "function") for (const move of one.getAnimations({ subtree: true })) move.finish();
  };

  const play = () => {
    playing = true;
    const width = page.clientWidth;
    const high = page.clientHeight;
    const from = one.getBoundingClientRect().top;
    flying.forEach((el, i) => {
      const at = el.getBoundingClientRect();
      const x = ((i * 0.618 + 0.13) % 1) * width - at.x - at.width / 2;
      const y = (((i + 0.5) / flying.length) * 0.9 + 0.05) * high - (at.y - from) - at.height / 2;
      const grown = 1.2 + roll() * 0.7;
      el.animate(
        [{ transform: `translate(${x}px,${y}px) rotate(${(roll() - 0.5) * 300}deg) scale(${grown})` }, { transform: "none" }],
        { duration: opening.flyMs, delay: 40 + roll() * 320, easing: opening.fly, fill: "backwards" },
      );
    });
    back.querySelectorAll<SVGPathElement>(".sp-shelf path").forEach((path) => {
      path.style.strokeDasharray = "1";
      const draw = [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }];
      path.animate(draw, { duration: opening.shelfMs, delay: opening.shelfWaitMs, easing: "ease-in-out", fill: "backwards" });
    });
    let began: number | null = null;
    const step = (now: number) => {
      began ??= now;
      const along = Math.max(0, Math.min(1, (now - began - OPENING_WAIT_MS) / opening.texMs));
      placeTex(along);
      if (along < 1) frame = requestAnimationFrame(step);
      else settle();
    };
    placeTex(0);
    frame = requestAnimationFrame(step);
  };

  /** Anything the visitor does ends the opening at once. */
  const skip = () => {
    if (playing) settle();
  };
  const SKIPS = ["wheel", "keydown", "touchmove", "pointerdown"] as const;
  for (const kind of SKIPS) window.addEventListener(kind, skip, { passive: true });

  let begun = false;
  const resized = () => {
    const [width, high] = [page.clientWidth, page.clientHeight];
    // A phone's address bar coming and going is not a new window.
    if (!begun) return;
    if (width === laid.width && (high === laid.height || (isPhone() && Math.abs(high - laid.height) < 120))) return;
    lay();
    settle();
  };
  window.addEventListener("resize", resized);

  // The words' own faces decide where the form ends, and so where the shelves go: wait for them, but not for long.
  let gone = false;
  const begin = () => {
    if (gone || begun) return;
    begun = true;
    page.dataset.opening = open ? "play" : "done";
    lay();
    if (open) play();
    else settle();
  };
  const patience = setTimeout(begin, FACES_WAIT_MS);
  const faces = document.fonts as FontFaceSet | undefined;
  const facesCame = () => {
    if (!begun) return;
    facesLate = true;
    if (!playing) settle();
  };
  faces?.addEventListener?.("loadingdone", facesCame);
  // Safari can wrap a line again after it says the faces are in, so a section that changes height is measured again.
  const regrown =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          if (begun && heights() !== laid.sections) facesCame();
        });
  for (const section of scenes) regrown?.observe(section);
  // Measuring the words is what makes the browser ask for their faces: before it, `ready` has nothing to wait for.
  void page.offsetHeight;
  void faces?.ready.then(begin);

  return () => {
    gone = true;
    clearTimeout(patience);
    regrown?.disconnect();
    cancelAnimationFrame(frame);
    for (const kind of SKIPS) window.removeEventListener(kind, skip);
    window.removeEventListener("resize", resized);
    faces?.removeEventListener?.("loadingdone", facesCame);
    clear();
  };
}
