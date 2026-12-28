import { storyColors } from "../design/tokens/landingColors";
import { ICONS, PARTS, PHONE, PHONE_MAX, WIDE, iconPlace, pictureOf, threadMap, type Board, type CardName } from "./storyLayout";
import { makeSquares, strokesOf } from "./storySquares";

/**
 * Plays the homepage (`StoryPage.web`): a wall of blue pinned to the screen
 * while the page scrolls through seven parts, with the logo's own squares
 * flying off one screen, writing the next part's icon, and landing as the next
 * screen. Scrolling is the only clock, apart from the opening and the two
 * parts that move by themselves (sound, and the map).
 *
 * React draws the page once and this moves it, so a frame never waits on a
 * render. Under "reduce motion" each part is simply shown.
 */
const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const seg = (x: number, from: number, to: number) => clamp((x - from) / (to - from));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const both = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const settle = (t: number) => 1 - (1 - t) ** 3;

/** The part of each scroll step spent moving to the next part. */
const LEAVE = 0.31;
const ARRIVE = 0.9;
/** Seconds of opening, and the clock's value once it is long over. */
const OPENED = 3;
const LONG_OPEN = 9;
/** Where the scroll ends: the last part, the blue closing, and a rest on the logo. */
const END = 7.12;
/** The longest the opening waits for its picture. */
const PICTURE_WAIT_MS = 2500;

/** Start the page moving. `page` is the element that scrolls. Answers how to stop. */
export function playStory(page: HTMLElement): () => void {
  const find = <T extends Element = HTMLElement>(selector: string) => page.querySelector<T>(selector)!;
  const track = find(".sp-track");
  const pin = find(".sp-pin");
  const stage = find(".sp-stage");
  const nav = find(".sp-nav");
  const word = find(".sp-word");
  const dot = find(".sp-word i");
  const end = find(".sp-end");
  const blue = find<HTMLCanvasElement>("canvas.sp-blue");
  const inkCanvas = find<HTMLCanvasElement>("canvas.sp-ink");
  const flying = find<HTMLCanvasElement>("canvas.sp-squares");
  const paint = blue.getContext("2d");
  const pen = inkCanvas.getContext("2d");
  const texts = [...page.querySelectorAll<HTMLElement>(".sp-text")];
  const lines = texts.map((text) => [...text.children] as HTMLElement[]);
  const labels = [...page.querySelectorAll<HTMLElement>(".sp-label")];
  const cursors = [...page.querySelectorAll<HTMLElement>(".sp-cursor")];
  const cards = Object.fromEntries(
    [...page.querySelectorAll<HTMLElement>(".sp-card")].map((card) => [card.dataset.card, card]),
  ) as Record<CardName, HTMLElement>;
  const picture = (name: CardName) => cards[name].firstElementChild as HTMLImageElement;
  if (paint === null || pen === null) return () => {};

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const squares = still ? null : makeSquares(flying);
  const icons = ICONS.map(strokesOf);
  const maps = new Map([WIDE, PHONE].map((b) => [b, threadMap(b)] as const));

  let board: Board = WIDE;
  let laid = "";
  let width = 0;
  let height = 0;
  let scale = 1;
  let left = 0;
  let top = 0;
  let ratio = 1;
  /** The logo's square on the stage: left, top, side. */
  let home: [number, number, number] = [0, 0, 1];
  let bluePainted = -1;
  let inked = false;

  function layout(): void {
    const now = [page.clientWidth, pin.clientHeight, devicePixelRatio].join();
    if (now === laid) return;
    const first = laid === "";
    laid = now;
    width = page.clientWidth;
    height = pin.clientHeight;
    const next = innerWidth <= PHONE_MAX ? PHONE : WIDE;
    const changed = first || next !== board;
    board = next;
    ratio = Math.min(devicePixelRatio || 1, 2);
    bluePainted = -1;
    for (const canvas of [blue, inkCanvas, flying]) {
      canvas.width = width * ratio;
      canvas.height = height * ratio;
    }
    scale = Math.min(width / board.width, height / board.height);
    left = (width - board.width * scale) / 2;
    top = board === PHONE ? (height - board.height * scale) * 0.4 : (height - board.height * scale) / 2;
    stage.style.cssText = `width:${board.width}px;height:${board.height}px;transform:translate(${left}px,${top}px) scale(${scale})`;
    // A phone zooms in on a field drawn under 16px, so the field is drawn larger as the stage shrinks.
    page.style.setProperty("--sp-scale", String(scale));
    const place = (el: HTMLElement, x: number, y: number) => {
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    };
    for (const [name, [x, y, w, h]] of Object.entries(board.cards) as [CardName, readonly number[]][]) {
      place(cards[name], x!, y!);
      cards[name].style.width = `${w}px`;
      cards[name].style.height = `${h}px`;
      const src = pictureOf(name, board === PHONE);
      if (picture(name).getAttribute("src") !== src) picture(name).src = src;
    }
    texts.forEach((text, i) => {
      const [x, y, w, size, align] = board.texts[i]!;
      place(text, x, y);
      text.style.width = `${w}px`;
      text.style.textAlign = align ?? "left";
      lines[i]![0]!.style.fontSize = `${size}px`;
    });
    place(word, (board.width - word.offsetWidth) / 2, board.wordTop);
    end.style.top = `${board.endTop}px`;
    home = [word.offsetLeft + dot.offsetLeft, board.wordTop + dot.offsetTop, dot.offsetWidth];
    labels.forEach((label, i) => {
      const [x, y, radius, , above] = board.clusters[i]!;
      place(label, x, y + (above ? -1 : 1) * (radius * 0.74 + (board === PHONE ? 16 : 28)));
    });
    cursors.forEach((cursor, i) => {
      const [x, y] = board.cards.note;
      place(cursor, x + board.cursors[i]![0], y + board.cursors[i]![1]);
    });
    if (changed) squares?.lay(board).then(redraw, () => {});
  }

  const show = (el: HTMLElement, opacity: number, down?: number) => {
    el.style.opacity = opacity.toFixed(3);
    el.style.visibility = opacity > 0.003 ? "visible" : "hidden";
    if (down !== undefined) el.style.transform = `translateY(${down.toFixed(1)}px)`;
  };

  /** Blue grows out of the logo's square at the start, and goes back into it at the end. */
  function paintBlue(share: number): void {
    if (share === bluePainted) return;
    bluePainted = share;
    paint!.setTransform(ratio, 0, 0, ratio, 0, 0);
    paint!.clearRect(0, 0, width, height);
    paint!.fillStyle = storyColors.blue;
    const side = home[2] * scale;
    const w = mix(side, width, share);
    const h = mix(side, height, share);
    const centred = both(seg(share, 0, 0.75));
    const x = mix(left + home[0] * scale + side / 2, width / 2, centred) - w / 2;
    const y = mix(top + home[1] * scale + side / 2, height / 2, centred) - h / 2;
    paint!.beginPath();
    paint!.roundRect(x, y, w, h, mix(side * 0.24, 0, share) + Math.sin(Math.PI * share) * 60 * scale);
    paint!.fill();
  }

  /** The hand-drawn icon, written on from its start and then taken away from its start. */
  function drawIcon(index: number, gone: number, written: number): void {
    const { strokes, total } = icons[index]!;
    const [x, y, size] = iconPlace(board);
    pen!.save();
    pen!.translate(x, y);
    pen!.scale(size, size);
    pen!.lineWidth = 6.4;
    pen!.lineCap = pen!.lineJoin = "round";
    pen!.strokeStyle = storyColors.white;
    for (const { shape, length, start } of strokes) {
      const from = clamp((gone * total - start) / length);
      const to = clamp((written * total - start) / length);
      if (to - from < 0.002) continue;
      pen!.setLineDash([(to - from) * length, 1e4]);
      pen!.lineDashOffset = -from * length;
      pen!.stroke(shape);
    }
    pen!.restore();
  }

  /** The threads between dots, and a dashed line from each tool to your notes with something travelling along it. */
  function drawMap(opacity: number, now: number): void {
    const unit = board.dot;
    pen!.strokeStyle = storyColors.white;
    pen!.lineWidth = unit * 1.2;
    pen!.globalAlpha = 0.34 * opacity;
    pen!.beginPath();
    for (const { from, to, bow } of maps.get(board)!.threads) {
      pen!.moveTo(from[0], from[1]);
      pen!.quadraticCurveTo((from[0] + to[0]) / 2 + bow, (from[1] + to[1]) / 2 - bow, to[0], to[1]);
    }
    pen!.stroke();
    // Without squares there are no dots, so the map draws its own.
    if (squares === null) {
      pen!.globalAlpha = opacity;
      pen!.fillStyle = storyColors.white;
      const side = board === PHONE ? 4.5 : 8;
      for (const [x, y] of maps.get(board)!.dots) pen!.fillRect(x - side / 2, y - side / 2, side, side);
    }
    const [mx, my, mr] = board.clusters[1]!;
    board.clusters.forEach(([x, y, radius], i) => {
      if (i === 1) return;
      const dx = x - mx;
      const dy = y - my;
      const far = Math.hypot(dx, dy);
      const a = [mx + (dx / far) * mr * 0.8, my + (dy / far) * mr * 0.74] as const;
      const b = [x - (dx / far) * radius * 0.92, y - (dy / far) * radius * 0.84] as const;
      const c = [(a[0] + b[0]) / 2 + dy * 0.1, (a[1] + b[1]) / 2 - dx * 0.1] as const;
      pen!.globalAlpha = 0.9 * opacity;
      pen!.lineWidth = unit * 2;
      pen!.setLineDash([unit * 7, unit * 7]);
      pen!.beginPath();
      pen!.moveTo(a[0], a[1]);
      pen!.quadraticCurveTo(c[0], c[1], b[0], b[1]);
      pen!.stroke();
      pen!.setLineDash([]);
      if (still) return;
      const t = (now * 0.3 + i * 0.27) % 1;
      const side = unit * 11;
      const at = (k: 0 | 1) => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * c[k] + t * t * b[k];
      pen!.globalAlpha = opacity * Math.min(1, t * 8, (1 - t) * 8);
      pen!.fillStyle = storyColors.highlighter;
      pen!.beginPath();
      pen!.roundRect(at(0) - side / 2, at(1) - side / 2, side, side, side * 0.24);
      pen!.fill();
    });
    pen!.globalAlpha = 1;
  }

  /** One frame: `opened` seconds into the opening, `at` parts down the page. */
  function draw(opened: number, at: number, now: number): void {
    const upTo = Math.min(PARTS.length - 1.001, at);
    const part = Math.floor(upTo);
    const turn = seg(upTo - part, LEAVE, ARRIVE);
    const ending = seg(at, 6.3, 6.95);
    const share = ending > 0 ? 1 - both(seg(ending, 0.46, 0.9)) : both(seg(opened, 0.45, 1.15));
    paintBlue(share);
    show(word, Math.max(1 - seg(opened, 0.5, 0.8), seg(ending, 0.78, 0.95)));
    const closed = seg(at, 6.85, 7);
    show(end, closed, mix(12, 0, settle(closed)));
    nav.classList.toggle("sp-dark", share < 0.93);
    nav.classList.toggle("sp-solid", at > 7);
    nav.style.opacity = opened < 1.1 || (ending > 0.05 && ending < 0.9) ? "0" : "1";

    const intro = still ? 1 : seg(opened, 0.8, 2.7);
    let solid = 0;
    PARTS.forEach((onto, i) => {
      const names: readonly CardName[] = onto ?? (i === 1 ? ["rec", "meet"] : []);
      names.forEach((name, j) => {
        const late = i === 1 ? 0.05 + j * 0.05 : j * 0.04;
        const arrive = settle(i === 0 ? seg(opened, 1.55, 2.1) : seg(at, i - 0.31 + late, i - 0.23 + late));
        const leave = seg(at, i + LEAVE, i + LEAVE + 0.12);
        const sharp = i === 0 ? seg(opened, 2.5, 2.8) : seg(at, i - 0.112 + j * 0.04, i - 0.05 + j * 0.04);
        // The picture stands in for the squares once they have landed, and gives way before they leave.
        const pictured = onto ? sharp * (1 - seg(at, i + LEAVE - 0.05, i + LEAVE + 0.01)) : 1;
        show(cards[name], arrive * (1 - leave), mix(28, 0, arrive));
        picture(name).style.opacity = (squares === null ? 1 : pictured).toFixed(3);
        if (onto && j === 0) solid = Math.max(solid, pictured);
      });
    });
    // The meeting's note is written a line at a time.
    const written = seg(at, 0.84, 1);
    const line = Math.min(board.noteLines.length - 1, Math.floor(written * board.noteLines.length));
    picture("meet").style.clipPath = still || written >= 1 ? "" : `inset(0 0 ${100 - board.noteLines[line]!}% 0)`;

    texts.forEach((text, i) => {
      const arrive = i === 0 ? seg(opened, 1.9, 2.6) : seg(at, i - 0.2, i);
      const leave = i === 6 ? seg(at, 6.18, 6.3) : seg(at, i + 0.29, i + 0.4);
      const on = arrive > 0 && leave < 1;
      // The parts that are only words stay readable to a screen reader wherever the page is.
      if (i === 0 || i === PARTS.length - 1) text.style.visibility = on ? "visible" : "hidden";
      lines[i]!.forEach((el, j) => {
        const up = settle(seg(arrive, j * 0.2, 0.6 + j * 0.2));
        el.style.opacity = (up * (1 - leave)).toFixed(3);
        el.style.transform = up === 1 ? "" : `translateY(${mix(24, 0, up).toFixed(1)}px)`;
      });
    });
    cursors.forEach((cursor, i) => show(cursor, seg(at, 1.98 + i * 0.06, 2.01 + i * 0.06) * (1 - seg(at, 2.23, 2.27))));
    const mapped = seg(at, 5.9, 6.04) * (1 - seg(at, 6.18, 6.3));
    for (const label of labels) label.style.opacity = String(mapped);

    const wrote = seg(turn, 0.17, 0.45);
    const unwrote = seg(turn, 0.52, 0.68);
    const writing = !still && wrote > 0 && unwrote < 1;
    if (inked) {
      pen!.setTransform(1, 0, 0, 1, 0, 0);
      pen!.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
      inked = false;
    }
    if (writing || mapped > 0) {
      inked = true;
      pen!.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * left, ratio * top);
      if (writing) drawIcon(part, unwrote, wrote);
      if (mapped > 0) drawMap(mapped, now);
    }
    squares?.draw({
      part,
      turn,
      intro,
      ending,
      alpha: 1 - solid,
      time: now % 1e4,
      screen: [left, top, width, height],
      scale,
      ratio,
      home: [home[0] + home[2] / 2, home[1] + home[2] / 2],
    });
  }

  let frame = 0;
  let stopped = false;
  /** The faces and the first picture are in, so the opening may start. */
  let ready = false;
  let opened = still ? LONG_OPEN : 0;
  let at = 0;
  let target = 0;
  let before = 0;
  let seen = -1;

  /** Whether anything on screen moves by itself: the opening, the sound and the map. */
  const alive = () => opened < OPENED || at !== seen || (!still && ((at > 0.85 && at < 1.4) || (at > 5.85 && at < 6.35)));

  /** Draw the next frame. A page that has settled asks for none, so a still page costs nothing until it scrolls. */
  function wake(): void {
    if (ready && !stopped && frame === 0) frame = requestAnimationFrame(step);
  }

  function step(ms: number): void {
    frame = 0;
    const now = ms / 1000;
    const passed = Math.min(0.05, now - (before || now));
    const box = track.getBoundingClientRect();
    target = clamp(-box.top / Math.max(1, box.height - height)) * END;
    if (before === 0) {
      // Reloaded, or come back to, part of the way down: no opening.
      if (page.scrollTop > 40) opened = LONG_OPEN;
      at = opened >= LONG_OPEN ? target : 0;
    }
    before = now;
    let settled = true;
    if (opened < LONG_OPEN) opened += passed * (target > 0.03 ? 3 : 1);
    if (still) at = Math.round(target) > 6 ? END : Math.round(target);
    else {
      const goal = opened < OPENED - 0.1 ? Math.min(target, 0.28) : target;
      at += (goal - at) * (1 - Math.exp(-passed * 10));
      if (Math.abs(goal - at) < 0.0004) at = goal;
      settled = at === goal;
    }
    if (alive() && (box.bottom > 0 || at !== seen)) draw(opened, at, still ? 0 : now);
    seen = at;
    if (!settled || alive()) wake();
  }

  function redraw(): void {
    seen = -1;
    wake();
  }

  let settling: ReturnType<typeof setTimeout> | undefined;
  const watch = new ResizeObserver(() => {
    clearTimeout(settling);
    settling = setTimeout(() => {
      if (stopped || laid === "") return;
      layout();
      redraw();
    }, 120);
  });
  watch.observe(pin);
  page.addEventListener("scroll", wake, { passive: true });

  const timeout = new Promise<void>((resolve) => setTimeout(resolve, PICTURE_WAIT_MS));
  const faces = Promise.all([
    document.fonts.load(`600 20px "Libron"`),
    document.fonts.load(`600 20px "Instrument Sans"`),
  ]).then(() => document.fonts.ready);
  Promise.race([faces, timeout])
    .catch(() => {})
    .then(() => {
      if (stopped) return;
      layout();
      return Promise.race([picture("win").decode(), timeout]).catch(() => {});
    })
    .then(() => {
      ready = true;
      wake();
    });

  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    clearTimeout(settling);
    watch.disconnect();
    page.removeEventListener("scroll", wake);
    squares?.stop();
  };
}
