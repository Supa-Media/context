/**
 * The picture a context.lc link previews with, at any moment of its loop:
 * "Less chaos." acted out. Nine hand-drawn notes sit tidily in the # mark, the
 * # falls into a tangle and the notes fly loose, then the tangle is pulled
 * straight and every note goes back to its place.
 *
 * The tangle is Tex's own scribble and the # the app icon's, without eyes: this
 * is the mark (`docs/brand/README.md`), not the mascot. The loop starts tidy, so
 * its first frame is the still other apps show.
 *
 * Pure: time in, SVG out. `scripts/render-link-video.mjs` films it.
 */
const { scribble, CX, CY } = require("../../../packages/shared/src/texShared/ink/texFigure.cjs");

const PAPER = "#EDE4D3";
const INK = "#2A45CF";
const CARD = "#FBF9F3";

/** Seconds: the whole loop, when the # falls apart, and when it is pulled straight. */
const LOOP = 8;
const FALL = 1.5;
const TIDY = 3.6;

/** The # is drawn on the icon's 100-unit board, this many pixels a unit, centred here. */
const UNIT = 6.1;
const CENTRE = [875, 315];
const at = (x, y) => [CENTRE[0] + (x - 50) * UNIT, CENTRE[1] + (y - 50) * UNIT];
/** The icon's four strokes (`hashStrokes` in `texFigure.cjs`): two down, two across. */
const STROKES = [
  [[40, 7], [30, 93]],
  [[70, 7], [60, 93]],
  [[13, 36], [93, 36]],
  [[7, 66], [87, 66]],
];

const clamp = (x) => Math.min(1, Math.max(0, x));
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOutBack = (x) => 1 + 1.9 * Math.pow(x - 1, 3) + 0.9 * Math.pow(x - 1, 2);
/** 0 to 1 over `seconds`, starting at `start`. */
const during = (t, start, seconds) => clamp((t - start) / seconds);

/**
 * How tangled stroke `s` is at `u` along it, 0 straight to 1. It lags along the
 * stroke, so a stroke crumples from one end and is pulled straight from it.
 */
function tangle(t, u, s) {
  return t < TIDY
    ? easeInOut(during(t, FALL + s * 0.05 + u * 0.35, 0.75))
    : 1 - easeInOut(during(t, TIDY + s * 0.12 + u * 0.55, 0.8));
}

function strokes(t) {
  const line = scribble(7);
  const n = line.length / 4;
  const loose = during(t, FALL, 0.8) * (1 - during(t, TIDY, 0.8));
  const roll = loose * 0.3 * Math.sin((t - FALL) * 4.4);
  const [cos, sin] = [Math.cos(roll), Math.sin(roll)];
  const size = 1.02 * (1 + loose * 0.03 * Math.sin(t * 17));
  return STROKES.map(([a, b], s) => {
    let mean = 0;
    const points = [];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const k = tangle(t, u, s);
      mean += k / n;
      const wobble = 0.9 * Math.sin(u * 11 + s * 2);
      const down = s < 2;
      const [hx, hy] = at(a[0] + (b[0] - a[0]) * u + (down ? wobble : 0), a[1] + (b[1] - a[1]) * u + (down ? 0 : wobble));
      const dx = (line[s * n + i][0] - CX) * size;
      const dy = (line[s * n + i][1] - CY) * size;
      const sx = CENTRE[0] + dx * cos - dy * sin;
      const sy = CENTRE[1] + dx * sin + dy * cos;
      points.push(`${(hx + (sx - hx) * k).toFixed(1)} ${(hy + (sy - hy) * k).toFixed(1)}`);
    }
    return `<path d="M${points.join("L")}" stroke-width="${(14 + 24 * (1 - mean) ** 2).toFixed(1)}"/>`;
  }).join("");
}

const ink = (d, width = 7) => `<path d="${d}" stroke-width="${width}"/>`;
/**
 * The nine notes, in the #'s reading order, each drawn about (0, 0) on a card
 * 116 square: where it lies once loose (x, y, turn: clear of the words on the
 * left), its slight turn at rest, and its place in the queue to go back.
 */
const NOTES = [
  { loose: [398, 112, -16], rest: -3, turn: 7, art: ink("M-32 -28h40", 10) + ink("M-32 -4h64M-32 14h56M-32 32h36", 6) },
  { loose: [860, 104, 14], rest: 2, turn: 1, art: ink("M-38 -24h76v50h-76zM-38 -22l38 30l38 -30") },
  { loose: [1086, 122, 28], rest: 3, turn: 2, art: ink("M-36 -22l8 9l14 -18M-36 10l8 9l14 -18M0 -20h34M0 12h34M-32 38h2M0 38h22") },
  { loose: [612, 112, 19], rest: 2, turn: 4, art: ink("M-36 -30q36 -9 72 0q9 24 0 46q-20 5 -38 4l-18 18v-19q-10 0 -16 -3q-8 -22 0 -46z") + ink("M-16 -7h.1M1 -7h.1M18 -7h.1", 11) },
  { loose: [1090, 340, -18], rest: -2, turn: 0, art: ink("M-13 22c-2 -15 -17 -18 -17 -34a30 30 0 0 1 60 0c0 16 -15 19 -17 34z") + ink("M-10 37h20", 8) },
  { loose: [1076, 512, 22], rest: -3, turn: 3, art: ink("M-36 -28h72v62h-72zM-18 -40v20M18 -40v20M-36 -9h72") + ink("M-15 12l10 10l20 -22", 8) },
  { loose: [430, 524, -15], rest: 3, turn: 8, art: ink("M-38 -32h76v64h-76zM-36 24l24 -28l17 18l12 -12l20 22") + ink("M17 -14h.1", 15) },
  { loose: [636, 516, 17], rest: -2, turn: 5, art: ink("M-36 -5v10M-22 -18v36M-8 -32v64M7 -14v28M21 -26v52M35 -8v16", 8) },
  { loose: [856, 522, -9], rest: 2, turn: 6, art: ink("M-38 -32h76v64h-76zM-38 -10h76M-38 11h76M-10 -32v64", 6.5) },
];
const NOTE_SIZE = 0.94;

/** The middle of the #'s cell `i`. The uprights lean, so its column does too. */
function cell(i) {
  const y = [21, 51, 81][Math.floor(i / 3)];
  const lean = ((y - 7) * 10) / 86;
  return at([40 - 15.5, 55, 70 + 15.5][i % 3] - lean, y);
}

function notes(t) {
  return NOTES.map(({ loose: [lx, ly, lturn], rest, turn, art }, i) => {
    const [hx, hy] = cell(i);
    const back = TIDY + 0.75 + turn * 0.13;
    const out = during(t, FALL + 0.1 + turn * 0.03, 0.85);
    const home = during(t, back, 0.62);
    // 0 in its cell, 1 lying loose.
    const away = home > 0 ? 1 - easeInOut(home) : easeOutBack(out);
    const adrift = during(t, FALL + 0.5, 0.6) * (1 - clamp(home * 2));
    const arc = (ly > CENTRE[1] ? -30 : 42) * Math.sin(Math.PI * home);
    const spin = Math.sin(Math.PI * out) * (i % 2 ? 40 : -40);
    const squash = 0.07 * Math.sin(Math.PI * during(t, back + 0.55, 0.3));
    const x = hx + (lx - hx) * away + adrift * 13 * Math.sin(t * 2.3 + i * 1.7);
    const y = hy + (ly - hy) * away + adrift * 14 * Math.sin(t * 2.9 + i * 2.3) + arc;
    const angle = rest + (lturn - rest) * away + adrift * 8 * Math.sin(t * 2.6 + i) + spin;
    const scale = `${(NOTE_SIZE * (1 + squash)).toFixed(3)} ${(NOTE_SIZE * (1 - squash)).toFixed(3)}`;
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(2)}) scale(${scale})"><rect x="-58" y="-58" width="116" height="116" rx="15" fill="${CARD}" stroke-width="7"/>${art}</g>`;
  }).join("");
}

/** Everything that moves, at `t` seconds. */
function sceneSvg(t) {
  // Redrawn slightly differently four times a second, like drawings on paper.
  const seed = 4 + (Math.floor(t * 4 + 1e-6) % 3);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">` +
    `<defs><filter id="brush" x="0" y="0" width="1200" height="630" filterUnits="userSpaceOnUse"><feTurbulence type="fractalNoise" baseFrequency=".022" numOctaves="2" seed="${seed}"/>` +
    `<feDisplacementMap in="SourceGraphic" scale="7" xChannelSelector="R" yChannelSelector="G"/></filter></defs>` +
    `<g filter="url(#brush)" fill="none" stroke="${INK}" stroke-linecap="round" stroke-linejoin="round">${strokes(t)}${notes(t)}</g></svg>`
  );
}

/** The page it is drawn on: the words hold still and the scene goes in `#scene`. */
function pageHtml(fontBase64) {
  return `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:"Instrument Sans";font-weight:600;src:url(data:font/ttf;base64,${fontBase64}) format("truetype")}
*{margin:0}
body{width:1200px;height:630px;overflow:hidden;position:relative;background:${PAPER};color:#16181C;font:600 128px/1 "Instrument Sans";-webkit-font-smoothing:antialiased}
svg{position:absolute;inset:0}
.word{position:absolute;left:64px;top:226px;letter-spacing:-.045em}
.dot{display:inline-block;width:.19em;height:.19em;margin-left:.035em;border-radius:22%;background:#2F7BF5}
.motto{position:absolute;left:70px;top:366px;font-size:56px;letter-spacing:-.03em;color:#55534E}
</style><div class="word">Context<i class="dot"></i></div><div class="motto">Less chaos.</div><div id="scene"></div>`;
}

module.exports = { sceneSvg, pageHtml, LOOP };
