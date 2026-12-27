import {
  ICONS,
  PARTS,
  PHONE,
  iconPlace,
  pictureOf,
  seeded,
  threadMap,
  type Board,
  type CardName,
} from "./storyLayout";
import { FRAGMENT, VERTEX } from "./storyShaders";

/**
 * The thousands of small squares the homepage is made of (`storyStage.ts`).
 *
 * Every part's squares are read off its own picture: the ink of the real
 * screenshot, square by square, so the screen they build is the screen that
 * then fades in over them. One WebGL draw per frame. A browser without WebGL 2
 * gets the same page without the squares, and the pictures simply fade in.
 */
type Square = { at: [number, number, number, number]; ink: [number, number, number, number] };

export type SquaresFrame = {
  part: number;
  turn: number;
  intro: number;
  ending: number;
  alpha: number;
  time: number;
  /** left, top, screen width, screen height */
  screen: [number, number, number, number];
  scale: number;
  ratio: number;
  home: [number, number];
};

const WHITE: Square["ink"] = [255, 253, 249, 255];
const SOUND: Square["ink"] = [255, 253, 249, 0];
/** How wide a picture is read at: enough to find its words. */
const READ_WIDTH = 560;
/** How far from the paper a pixel is before it counts as ink. */
const INK_DISTANCE = 80;

const countFor = (board: Board) => (board === PHONE ? 2400 : 3600);

type Inked = { x: number; y: number; ink: [number, number, number] }[];

/** `count` inked spots of a picture, as shares of its width and height. */
export function inkOf(pixels: Uint8ClampedArray, width: number, height: number, count: number): Inked {
  const shades = new Map<number, number>();
  for (let i = 0; i < pixels.length; i += 16) {
    const shade = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!;
    shades.set(shade, (shades.get(shade) ?? 0) + 1);
  }
  let paper = 0;
  let most = 0;
  for (const [shade, seen] of shades) if (seen > most) [paper, most] = [shade, seen];
  const [r, g, b] = [paper >> 16, (paper >> 8) & 255, paper & 255];
  const spots: number[] = [];
  for (let i = 0; i < width * height; i++) {
    const at = i * 4;
    if (Math.abs(pixels[at]! - r) + Math.abs(pixels[at + 1]! - g) + Math.abs(pixels[at + 2]! - b) > INK_DISTANCE) spots.push(i);
  }
  if (spots.length === 0) return [];
  const random = seeded(4);
  return Array.from({ length: count }, () => {
    const spot = spots[Math.floor(random() * spots.length)]!;
    return {
      x: ((spot % width) + 0.5) / width,
      y: (Math.floor(spot / width) + 0.5) / height,
      ink: [pixels[spot * 4]!, pixels[spot * 4 + 1]!, pixels[spot * 4 + 2]!],
    };
  });
}

async function readPicture(src: string, count: number): Promise<{ inked: Inked; shape: number }> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const width = READ_WIDTH;
  const height = Math.round((width * image.naturalHeight) / image.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  if (pen === null) return { inked: [], shape: height / width };
  pen.drawImage(image, 0, 0, width, height);
  return { inked: inkOf(pen.getImageData(0, 0, width, height).data, width, height, count), shape: height / width };
}

export function makeSquares(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "low-power" });
  if (gl === null) return null;

  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  let steps: (WebGLVertexArrayObject | null)[] = [];
  let buffers: WebGLBuffer[] = [];
  let board: Board | null = null;
  let count = 0;
  /** Bumped by each build, so a picture that arrives late for an old board is dropped. */
  let build = 0;
  let ready = start();

  function start(): boolean {
    const program = gl!.createProgram();
    for (const [kind, source] of [
      [gl!.VERTEX_SHADER, VERTEX],
      [gl!.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl!.createShader(kind);
      if (shader === null) return false;
      gl!.shaderSource(shader, source);
      gl!.compileShader(shader);
      gl!.attachShader(program, shader);
    }
    gl!.linkProgram(program);
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) return false;
    gl!.useProgram(program);
    uniforms = Object.fromEntries(
      ["uBoard", "uScreen", "uWave", "uTime", "uTurn", "uIntro", "uEnding", "uAlpha", "uTall", "uHome"].map((name) => [
        name,
        gl!.getUniformLocation(program, name),
      ]),
    );
    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
    return true;
  }

  function store(data: Float32Array | Uint8Array): WebGLBuffer {
    const buffer = gl!.createBuffer();
    gl!.bindBuffer(gl!.ARRAY_BUFFER, buffer);
    gl!.bufferData(gl!.ARRAY_BUFFER, data, gl!.STATIC_DRAW);
    buffers.push(buffer);
    return buffer;
  }

  /** The squares of one part, in the order they fly: left to right, a little shuffled. */
  async function squaresOf(part: number, on: Board, random: () => number): Promise<{ at: WebGLBuffer; ink: WebGLBuffer } | null> {
    const squares: Square[] = [];
    const names = PARTS[part];
    if (names) {
      const pictures = await Promise.all(names.map((name: CardName) => readPicture(pictureOf(name, on === PHONE), count)));
      if (on !== board) return null;
      if (pictures.some(({ inked }) => inked.length === 0)) return null;
      const share = names.length > 1 ? 0.72 : 1;
      for (let i = 0; i < count; i++) {
        const which = i < count * share ? 0 : 1;
        const { inked, shape } = pictures[which]!;
        const [left, top, width, height] = on.cards[names[which]!];
        const spot = inked[i]!;
        // The picture fills the card's width and the card cuts off what hangs below.
        const tall = width * shape;
        const down = spot.y * tall;
        squares.push({ at: [left + spot.x * width, top + (down > height ? (down * 7.3) % height : down), on.dot * 2.6, 0], ink: [...spot.ink, 255] });
      }
    } else if (part === 1) {
      const bars = on === PHONE ? 30 : 26;
      const rows = count / bars;
      for (let i = 0; i < count; i++) {
        squares.push({ at: [((i % bars) + 0.5) / bars, ((Math.floor(i / bars) + 0.5) / rows) * 2 - 1, on === PHONE ? 5 : 6, 0], ink: SOUND });
      }
    } else {
      const { dots } = threadMap(on);
      for (let i = 0; i < count; i++) {
        const [x, y] = dots[i % dots.length]!;
        squares.push({ at: [x, y, on === PHONE ? 4.5 : 8, 0], ink: WHITE });
      }
    }
    const order = (square: Square) => (part === 1 ? square.at[0] : square.at[0] + square.at[1] * 0.35);
    squares.sort((a, b) => order(a) - order(b));
    for (let i = 0; i < count; i++) {
      const j = Math.min(count - 1, Math.floor(i + random() * count * 0.06));
      [squares[i], squares[j]] = [squares[j]!, squares[i]!];
    }
    const at = new Float32Array(count * 4);
    const ink = new Uint8Array(count * 4);
    squares.forEach((square, i) => {
      at.set(square.at, i * 4);
      ink.set(square.ink, i * 4);
    });
    return { at: store(at), ink: store(ink) };
  }

  /** Where each square sits on an icon's strokes, in the order the pencil draws them. */
  function penOf(icon: readonly string[], on: Board, random: () => number): WebGLBuffer {
    const [left, top, scale] = iconPlace(on);
    const { strokes, total } = strokesOf(icon);
    const at = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const share = (i + 0.5) / count;
      const along = share * total;
      const stroke = strokes.find((s) => along <= s.start + s.length) ?? strokes[strokes.length - 1]!;
      const point = stroke.path.getPointAtLength(along - stroke.start);
      const angle = random() * Math.PI * 2;
      const out = Math.sqrt(random()) * 2.5;
      at.set([left + (point.x + Math.cos(angle) * out) * scale, top + (point.y + Math.sin(angle) * out) * scale, on.dot * 5, share], i * 4);
    }
    return store(at);
  }

  /** Read the pictures and lay out every step, the first part first so the page can open. */
  async function lay(next: Board): Promise<void> {
    board = next;
    count = countFor(next);
    const mine = ++build;
    for (const step of steps) gl!.deleteVertexArray(step);
    for (const buffer of buffers) gl!.deleteBuffer(buffer);
    steps = ICONS.map(() => null);
    buffers = [];
    if (!ready) return;
    const random = seeded(11);
    const chances = store(Float32Array.from({ length: count * 4 }, () => random()));
    let from = await squaresOf(0, next, random);
    for (let i = 0; i < ICONS.length; i++) {
      if (mine !== build) return;
      const to = await squaresOf(i + 1, next, random);
      if (mine !== build) return;
      if (from !== null && to !== null) {
        const step = gl!.createVertexArray();
        gl!.bindVertexArray(step);
        const feed = (slot: number, buffer: WebGLBuffer, kind: number = gl!.FLOAT) => {
          gl!.bindBuffer(gl!.ARRAY_BUFFER, buffer);
          gl!.enableVertexAttribArray(slot);
          gl!.vertexAttribPointer(slot, 4, kind, kind !== gl!.FLOAT, 0, 0);
        };
        feed(0, from.at);
        feed(1, from.ink, gl!.UNSIGNED_BYTE);
        feed(2, penOf(ICONS[i]!, next, random));
        feed(3, to.at);
        feed(4, to.ink, gl!.UNSIGNED_BYTE);
        feed(5, chances);
        steps[i] = step;
      }
      from = to;
    }
  }

  const lost = (event: Event) => {
    event.preventDefault();
    ready = false;
    build += 1;
    steps = [];
    buffers = [];
  };
  const restored = () => {
    ready = start();
    if (board !== null) lay(board).catch(() => {});
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);

  return {
    lay,
    draw(frame: SquaresFrame): void {
      const step = steps[frame.part];
      const shown = ready && board !== null && step != null && frame.alpha > 0.004 && frame.intro > 0 && frame.ending < 0.79;
      canvas.hidden = !shown;
      if (!shown) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindVertexArray(step);
      gl.uniform4f(uniforms.uBoard!, board!.width, board!.height, frame.scale, frame.ratio);
      gl.uniform4fv(uniforms.uScreen!, frame.screen);
      gl.uniform4fv(uniforms.uWave!, board!.wave);
      gl.uniform1f(uniforms.uTime!, frame.time);
      gl.uniform1f(uniforms.uTurn!, frame.turn);
      gl.uniform1f(uniforms.uIntro!, frame.intro);
      gl.uniform1f(uniforms.uEnding!, frame.ending);
      gl.uniform1f(uniforms.uAlpha!, frame.alpha);
      gl.uniform1f(uniforms.uTall!, frame.screen[3] / frame.scale);
      gl.uniform2fv(uniforms.uHome!, frame.home);
      gl.drawArrays(gl.POINTS, 0, count);
    },
    stop(): void {
      build += 1;
      board = null;
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      for (const step of steps) gl.deleteVertexArray(step);
      for (const buffer of buffers) gl.deleteBuffer(buffer);
    },
  };
}

type Stroke = { path: SVGPathElement; shape: Path2D; length: number; start: number };

/** An icon's strokes with how long each is and where it starts, so it can be drawn on like a pencil line. */
export function strokesOf(icon: readonly string[]): { strokes: Stroke[]; total: number } {
  let start = 0;
  const strokes = icon.map((d) => {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    const length = path.getTotalLength();
    const stroke = { path, shape: new Path2D(d), length, start };
    start += length;
    return stroke;
  });
  return { strokes, total: start };
}
