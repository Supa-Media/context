/**
 * The office's canvas art: the approved mockup's drawing (Dev2's Supa HQ mockup, Dec 16, 2026), ported line for line
 * so the live office looks like the mock: the same projection, walls, boards, zone floors, desks, sprites, tags,
 * meters, envelopes, bubbles and Tex. Web only (`OfficeFloor.web.tsx` owns the canvas and the clock); pure drawing
 * over a 2D context, so the scene is the mockup's and the data is the live read's (`officeCast.ts`).
 *
 * The scene is 1120 by 680. Art is drawn at 2x on the floor grid (`P`), tags and bubbles at 1x on top. `k` is the
 * backing store's scale (the device pixel ratio), applied under every transform.
 */
import { nightWash, officeArt as A, shadeArt as shade } from "../../../design/tokens/officeColors";
import { memberWords, tagWords, type CastMember, type Spot } from "./officeCast";

export const SCENE_W = 1120;
export const SCENE_H = 680;
const OX = 240;
const OY = 74;
/** The floor grid to the 2x art plane. */
export const P = (x: number, y: number): [number, number] => [OX + (x - y) * 16, OY + (x + y) * 8];
const R = (v: number) => Math.round(v * 2) / 2;
const up = (p: readonly [number, number], k: number): [number, number] => [p[0], p[1] - k];
const SANS = '"Instrument Sans", sans-serif';
const SERIF = '"Instrument Serif", Georgia, serif';

type Ctx = CanvasRenderingContext2D;

/** Set a transform under the backing scale `k`. */
function T(c: Ctx, k: number, a: number, b: number, cc: number, d: number, e: number, f: number) {
  c.setTransform(a * k, b * k, cc * k, d * k, e * k, f * k);
}


function poly(c: Ctx, pts: readonly (readonly [number, number])[], fill: string) {
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

function box(c: Ctx, x: number, y: number, w: number, d: number, h: number, z: number, col: string, faceL?: string, faceR?: string) {
  const a = P(x, y);
  const b = P(x + w, y);
  const cc = P(x + w, y + d);
  const e = P(x, y + d);
  poly(c, [up(e, z), up(cc, z), up(cc, z + h), up(e, z + h)], faceL ?? shade(col, -0.18));
  poly(c, [up(cc, z), up(b, z), up(b, z + h), up(cc, z + h)], faceR ?? shade(col, -0.32));
  poly(c, [up(a, z + h), up(b, z + h), up(cc, z + h), up(e, z + h)], col);
}

function rect(c: Ctx, x: number, y: number, w: number, h: number, f: string) {
  c.fillStyle = f;
  c.fillRect(R(x), R(y), w, h);
}

function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  if (typeof c.roundRect === "function") c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
}

const zoneOf = (i: number, j: number): keyof typeof A.floor => (j < 5 ? (i < 6 ? "exec" : i < 12 ? "meet" : "brk") : j < 6 ? "hall" : i < 6 ? "eng" : i < 12 ? "pg" : "ops");

/** The room: walls, windows, boards, floors and the floors' names. Drawn once into its own canvas. */
export function drawRoom(g: Ctx, k: number, board: { title: string; sub: string; heading: string; lines: readonly string[] }) {
  g.imageSmoothingEnabled = false;
  T(g, k, 2, 0, 0, 2, 0, 0);
  const WH = 58;
  poly(g, [P(0, 0), P(0, 14), up(P(0, 14), WH), up(P(0, 0), WH)], A.wallLeft);
  poly(g, [P(0, 0), P(18, 0), up(P(18, 0), WH), up(P(0, 0), WH)], A.wallBack);
  poly(g, [up(P(0, 14), WH), up(P(0, 0), WH), up(P(18, 0), WH), up(P(18, 0), WH + 4), up(P(0, 0), WH + 4), up(P(0, 14), WH + 4)], A.wallTop);
  for (let x = 6.6; x < 17.5; x += 1.5) {
    if (x > 11.4 && x < 12.8) continue;
    poly(g, [up(P(x, 0), 16), up(P(x + 1.1, 0), 16), up(P(x + 1.1, 0), 46), up(P(x, 0), 46)], A.window);
    poly(g, [up(P(x + 0.52, 0), 16), up(P(x + 0.58, 0), 16), up(P(x + 0.58, 0), 46), up(P(x + 0.52, 0), 46)], A.wallBack);
  }
  poly(g, [up(P(0, 9.4), 22), up(P(0, 3.2), 22), up(P(0, 3.2), 48), up(P(0, 9.4), 48)], A.board);
  poly(g, [up(P(1.0, 0), 18), up(P(4.6, 0), 18), up(P(4.6, 0), 46), up(P(1.0, 0), 46)], A.priorities);
  poly(g, [up(P(12.9, 0), 20), up(P(14.9, 0), 20), up(P(14.9, 0), 42), up(P(12.9, 0), 42)], A.board);
  for (let i = 0; i < 18; i++)
    for (let j = 0; j < 14; j++) {
      const z = zoneOf(i, j);
      poly(g, [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], shade(A.floor[z], (i + j) % 2 ? 0.05 : -0.02));
      if (z === "brk") poly(g, [P(i, j + 0.48), P(i + 1, j + 0.48), P(i + 1, j + 0.52), P(i, j + 0.52)], shade(A.floor.brk, -0.12));
    }
  poly(g, [P(0, 14), P(18, 14), up(P(18, 14), -5), up(P(0, 14), -5)], A.plinthFront);
  poly(g, [P(18, 0), P(18, 14), up(P(18, 14), -5), up(P(18, 0), -5)], A.plinthSide);
  // Words on the walls and the floor, at 1x.
  const wall = (x0: number, y0: number, h: number, ax: number, ay: number, fn: () => void) => {
    const p = up(P(x0, y0), h);
    T(g, k, ax, ay, 0, 1, p[0] * 2, p[1] * 2);
    fn();
  };
  g.textBaseline = "alphabetic";
  wall(0, 9.0, 40, 1, -0.5, () => {
    g.fillStyle = A.boardTitle;
    g.font = `700 30px ${SANS}`;
    g.fillText(board.title, 0, 0, 200);
    g.fillStyle = A.boardSub;
    g.font = `600 15px ${SANS}`;
    g.fillText(board.sub, 2, 26, 200);
  });
  wall(1.15, 0, 42, 1, 0.5, () => {
    g.fillStyle = A.prioritiesInk;
    g.font = `600 12px ${SANS}`;
    g.fillText(board.heading, 6, 4, 100);
    g.font = `11px ${SANS}`;
    board.lines.slice(0, 2).forEach((line, n) => g.fillText(`${n + 1} ${line}`, 6, 20 + n * 14, 100));
  });
  wall(13.0, 0, 38, 1, 0.5, () => {
    g.fillStyle = A.coffeeInk;
    g.font = `600 12px ${SANS}`;
    g.fillText("Coffee", 6, 6);
    g.font = `11px ${SANS}`;
    g.fillText("tea · water", 6, 22);
  });
  const floor = (x: number, y: number, text: string) => {
    const p = P(x, y);
    T(g, k, 1, 0.5, -1, 0.5, p[0] * 2, p[1] * 2);
    g.fillStyle = A.floorWords;
    g.font = `700 13px ${SANS}`;
    g.fillText(text, 0, 0);
  };
  floor(0.3, 4.75, "Exec suite");
  floor(6.3, 4.75, "Meeting room");
  floor(12.3, 4.75, "Break room");
  floor(0.3, 13.75, "Engineering");
  floor(6.3, 13.75, "Product & Growth");
  floor(12.3, 13.75, "Operations");
  T(g, k, 1, 0, 0, 1, 0, 0);
}

/** A figure on the floor, moving or not. */
export interface Walker {
  pos: [number, number];
  path: [number, number][];
  walking: boolean;
  bubble: string | null;
  until: number;
}

/** The mockup's walk: along the hall when crossing floors, then to the spot. */
export function walkTo(v: Walker, target: Spot) {
  const hall = 5.5;
  const pts: [number, number][] = [];
  if (Math.abs(v.pos[1] - target[1]) > 0.3 || Math.abs(v.pos[0] - target[0]) > 3) pts.push([v.pos[0], hall], [target[0], hall]);
  pts.push([target[0], target[1]]);
  v.path = pts;
}

/** Step a walker along its path. */
export function step(v: Walker, dt: number, speed = 3.4) {
  if (v.path.length === 0) {
    v.walking = false;
    return;
  }
  const tg = v.path[0];
  const dx = tg[0] - v.pos[0];
  const dy = tg[1] - v.pos[1];
  const d = Math.hypot(dx, dy);
  const s = speed * dt;
  v.walking = true;
  if (d <= s) {
    v.pos = [tg[0], tg[1]];
    v.path.shift();
  } else {
    v.pos = [v.pos[0] + (dx / d) * s, v.pos[1] + (dy / d) * s];
  }
}

export interface Flight {
  a: [number, number];
  b: [number, number];
  t0: number;
  dur: number;
}

export interface SceneState {
  members: readonly CastMember[];
  walkers: ReadonlyMap<string, Walker>;
  tex: Walker;
  flights: readonly Flight[];
  selected: string | null;
  /** Hours into the day, Eastern, for day and night. */
  hour: number;
  t: number;
}

/** Where a member's figure stands now, on the floor grid. */
const standOf = (m: CastMember, walkers: ReadonlyMap<string, Walker>): [number, number] => walkers.get(m.id)?.pos ?? [m.at[0], m.at[1]];

/** Drawn without a figure: a seat nobody holds, a bot never started. */
const empty = (m: CastMember) => m.status === "vacant" || m.status === "never";

/** The art above the floor, back to front: partitions, desks, furniture and the figures. */
function items(state: SceneState): { depth: number; fn: (c: Ctx) => void }[] {
  const { t } = state;
  const L: { depth: number; fn: (c: Ctx) => void }[] = [];
  const add = (depth: number, fn: (c: Ctx) => void) => L.push({ depth, fn });
  for (const x of [6, 12]) {
    for (let y = 0; y < 4.4; y += 1.1) {
      const y2 = Math.min(4.4, y + 1.1);
      add(x + y2, (c) => {
        poly(c, [P(x, y), P(x, y2), up(P(x, y2), 30), up(P(x, y), 30)], A.glass);
        poly(c, [up(P(x, y), 30), up(P(x, y2), 30), up(P(x, y2), 32), up(P(x, y), 32)], A.glassTop);
      });
    }
    for (let y = 6.4; y < 13.6; y += 1.2) {
      const y2 = Math.min(13.6, y + 1.2);
      add(x + y2, (c) => box(c, x - 0.06, y, 0.12, y2 - y, 9, 0, A.divider));
    }
  }
  for (const m of state.members) {
    const [dx, dy] = m.desk;
    add(dx + dy - 1.0, (c) => {
      box(c, dx - 0.7, dy - 0.68, 0.42, 0.42, 4, 0, A.chair);
      box(c, dx - 0.7, dy - 0.68, 0.1, 0.42, 10, 4, A.chair);
    });
    add(dx + dy + 2, (c) => {
      box(c, dx, dy, 1, 1, 10, 0, A.desk, A.deskLeft, A.deskRight);
      const glow = m.status === "online" || m.status === "idle" ? A.glowOn : empty(m) ? A.glowDark : A.glowOff;
      box(c, dx + 0.52, dy + 0.06, 0.4, 0.2, 8, 10, A.screen, glow, A.screenSide);
      for (let i = 0; i < Math.min(m.waiting, 5); i++) {
        const p = P(dx + 0.28, dy + 0.62);
        rect(c, p[0] - 3, p[1] - 11.5 - i * 1.5, 6, 2, i % 2 ? A.paperA : A.paperB);
      }
      for (let i = 0; i < Math.min(m.working, 3); i++) {
        const p = P(dx + 0.4, dy + 0.18);
        rect(c, p[0] - 2 + i * 2.5, p[1] - 15 - (Math.floor(t * 2 + i) % 2) * 0.5, 2, 4, A.workBar);
      }
    });
  }
  // The meeting room: its table and six chairs.
  add(7.2 + 1.6 + 3 + 1.6, (c) => box(c, 7.2, 1.7, 3, 1.4, 9, 0, A.table));
  const chairs: Spot[] = [
    [7.5, 1.15],
    [8.6, 1.15],
    [9.7, 1.15],
    [7.5, 3.6],
    [8.6, 3.6],
    [9.7, 3.6],
  ];
  for (const s of chairs) add(s[0] + s[1] - 0.6, (c) => box(c, s[0] - 0.2, s[1] - (s[1] < 2 ? 0.35 : -0.05), 0.4, 0.3, 4, 0, A.seat));
  // The break room: counter, coffee machine and its steam, sofa, table.
  add(13.2 + 0.15 + 2.6 + 0.6, (c) => {
    box(c, 13.2, 0.15, 2.6, 0.6, 11, 0, A.counter);
    box(c, 13.4, 0.2, 0.5, 0.4, 10, 11, A.machine, A.machineLeft, A.machineRight);
    const p = P(13.62, 0.5);
    rect(c, p[0] - 1, p[1] - 16 - (Math.floor(t * 2) % 3), 1, 2, A.steam);
  });
  add(16.3 + 1.6 + 1 + 2.4, (c) => {
    box(c, 16.3, 1.6, 0.9, 2.4, 6, 0, A.sofa);
    box(c, 16.95, 1.6, 0.3, 2.4, 13, 0, A.sofaBack);
  });
  add(14.3 + 2.6 + 1.0, (c) => box(c, 14.4, 2.7, 0.7, 0.7, 7, 0, A.coffeeTable));
  // Plants, the server rack and the mail sorter.
  const plants: Spot[] = [
    [5.2, 0.3],
    [11.2, 0.3],
    [17.2, 4.2],
    [5.0, 13.0],
    [11.0, 13.0],
    [17.2, 13.0],
  ];
  for (const [x, y] of plants)
    add(x + y + 0.8, (c) => {
      box(c, x, y, 0.4, 0.4, 6, 0, A.pot);
      const p = P(x + 0.2, y + 0.2);
      rect(c, p[0] - 5, p[1] - 17, 10, 8, A.leaves[0]);
      rect(c, p[0] - 3.5, p[1] - 21, 7, 5, A.leaves[1]);
      rect(c, p[0] - 1.5, p[1] - 23, 3, 3, A.leaves[2]);
    });
  add(4.6 + 12.6 + 1.5, (c) => {
    box(c, 4.6, 12.6, 0.6, 0.9, 26, 0, A.rack);
    for (let n = 0; n < 4; n++) {
      const p = P(4.6, 13.2);
      rect(c, p[0] + 2 + (n % 2) * 3, p[1] - 22 + n * 4, 1.5, 1.5, Math.floor(t * 4 + n) % 3 ? A.rackOn : A.rackOff);
    }
  });
  add(15.6 + 11.4 + 2.4, (c) => {
    box(c, 15.6, 11.4, 1.6, 0.8, 14, 0, A.sorter);
    for (let n = 0; n < 4; n++) {
      const p = P(15.8 + n * 0.35, 12.2);
      rect(c, p[0] - 2, p[1] - 11, 4, 3, A.envelope);
    }
  });
  for (const m of state.members) {
    if (empty(m)) continue;
    const v = state.walkers.get(m.id);
    const pos = standOf(m, state.walkers);
    add(pos[0] + pos[1] + 0.01, (c) => drawPerson(c, m, pos, v?.walking ?? false, t, state.selected === m.id));
  }
  add(state.tex.pos[0] + state.tex.pos[1] + 0.01, (c) => drawTex(c, state.tex, t));
  L.sort((x, y) => x.depth - y.depth);
  return L;
}

/** One figure: a person in their clothes or a bot in its shell, faded when offline, grey when paused. */
export function drawPerson(c: Ctx, m: CastMember, pos: readonly [number, number], walking: boolean, t: number, selected: boolean) {
  const p = P(pos[0], pos[1]);
  const x = R(p[0]);
  const y = R(p[1]);
  const bob = walking ? Math.floor(t * 8) % 2 : 0;
  const lg = walking ? (Math.floor(t * 8) % 2 ? 1 : -1) : 0;
  if (selected) {
    c.strokeStyle = A.tex;
    c.lineWidth = 1.5;
    c.beginPath();
    c.ellipse(x, y, 8, 3.5, 0, 0, Math.PI * 2);
    c.stroke();
  }
  c.globalAlpha = m.status === "offline" ? 0.45 : 1;
  c.fillStyle = A.shadow;
  c.beginPath();
  c.ellipse(x, y, 5.5, 2.2, 0, 0, Math.PI * 2);
  c.fill();
  if ("shirt" in m.look) {
    const { shirt, skin, hair } = m.look;
    rect(c, x - 3, y - 6 + (lg > 0 ? 1 : 0), 2, 6, A.legs);
    rect(c, x + 1, y - 6 + (lg < 0 ? 1 : 0), 2, 6, A.legs);
    rect(c, x - 4, y - 14 - bob, 8, 9, shirt);
    rect(c, x - 5, y - 13 - bob, 1, 6, skin);
    rect(c, x + 4, y - 13 - bob, 1, 6, skin);
    rect(c, x - 3.5, y - 21 - bob, 7, 7, skin);
    rect(c, x - 4, y - 22.5 - bob, 8, 3, hair);
    rect(c, x - 4, y - 20 - bob, 1, 3, hair);
    rect(c, x - 2, y - 17.5 - bob, 1, 1, A.eyes);
    rect(c, x + 1, y - 17.5 - bob, 1, 1, A.eyes);
  } else {
    const lit = m.status === "online" || m.status === "idle";
    const shell = m.status === "paused" ? A.paused : m.look.shell;
    rect(c, x - 3, y - 5 + (lg > 0 ? 1 : 0), 2, 5, A.botLimbs);
    rect(c, x + 1, y - 5 + (lg < 0 ? 1 : 0), 2, 5, A.botLimbs);
    rect(c, x - 4, y - 13 - bob, 8, 8, shade(shell, -0.28));
    rect(c, x - 5, y - 12 - bob, 1, 5, A.botLimbs);
    rect(c, x + 4, y - 12 - bob, 1, 5, A.botLimbs);
    rect(c, x - 4.5, y - 22 - bob, 9, 8, shell);
    rect(c, x - 3.5, y - 20.5 - bob, 7, 4, A.botFace);
    const blink = Math.floor(t * 0.7 + m.desk[0]) % 5 === 0 && t % 1.4 < 0.15;
    const eye = lit ? A.botEyeOn : A.botEyeOff;
    if (!blink) {
      rect(c, x - 2.5, y - 19.5 - bob, 2, 1.5, eye);
      rect(c, x + 0.5, y - 19.5 - bob, 2, 1.5, eye);
    }
    rect(c, x - 0.5, y - 25 - bob, 1, 3, A.botLimbs);
    rect(c, x - 1, y - 26.5 - bob, 2, 2, lit ? A.antennaOn : A.botEyeOff);
  }
  c.globalAlpha = 1;
}

function drawTex(c: Ctx, v: Walker, t: number) {
  const p = P(v.pos[0], v.pos[1]);
  const x = R(p[0]);
  const y = R(p[1]);
  const bob = v.walking ? Math.floor(t * 8) % 2 : Math.floor(t * 2) % 2 ? 0.5 : 0;
  c.fillStyle = A.shadow;
  c.beginPath();
  c.ellipse(x, y, 5.5, 2.2, 0, 0, Math.PI * 2);
  c.fill();
  rect(c, x - 3, y - 5, 2, 5, A.texDark);
  rect(c, x + 1, y - 5, 2, 5, A.texDark);
  rect(c, x - 4, y - 13 - bob, 8, 8, A.tex);
  rect(c, x - 6, y - 24 - bob, 12, 9, A.texScreen);
  rect(c, x - 5, y - 15 - bob, 3, 2, A.texScreen);
  const on = Math.floor(t * 3) % 3;
  for (let i = 0; i < 3; i++) rect(c, x - 3.5 + i * 3, y - 20.5 - bob, 2, 2, i === on ? A.tex : A.texDot);
}

function envelope(c: Ctx, x: number, y: number) {
  rect(c, x - 4, y - 3, 8, 6, A.envelope);
  rect(c, x - 3, y - 2, 2, 1, A.envelopeLine);
  rect(c, x - 1, y - 1, 2, 1, A.envelopeLine);
  rect(c, x + 1, y - 2, 2, 1, A.envelopeLine);
  rect(c, x - 0.5, y, 1, 1, A.envelopeSeal);
}

/** A tag's box at 1x, for hit tests: centred on x, top at y. */
export interface TagRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function label(c: Ctx, text: string, x: number, y: number, o: { bold?: boolean; swipe?: boolean; mark?: string | null; muted?: boolean; color?: string } = {}): number {
  c.font = `${o.bold ? "600 " : ""}12px ${SANS}`;
  const tw = c.measureText(text).width;
  const w = tw + 12;
  const bx = Math.round(x - w / 2);
  const by = Math.round(y);
  c.fillStyle = A.tag;
  roundRect(c, bx, by, w, 18, 6);
  c.fill();
  c.strokeStyle = A.tagEdge;
  c.lineWidth = 1;
  c.stroke();
  if (o.swipe) {
    c.fillStyle = A.swipe;
    c.beginPath();
    c.moveTo(bx + 4, by + 5);
    c.lineTo(bx + w - 3, by + 4);
    c.lineTo(bx + w - 5, by + 15);
    c.lineTo(bx + 5, by + 15.5);
    c.closePath();
    c.fill();
  }
  c.fillStyle = o.color ?? (o.muted ? A.inkMuted : A.ink);
  c.fillText(text, bx + 6, by + 13);
  if (o.mark) {
    c.strokeStyle = o.mark;
    c.lineWidth = 1.6;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(bx + 6, by + 16);
    c.bezierCurveTo(bx + 6 + tw * 0.3, by + 14.5, bx + 6 + tw * 0.6, by + 17, bx + 6 + tw, by + 15);
    c.stroke();
  }
  return w;
}

function labelWidth(c: Ctx, text: string, bold: boolean): number {
  c.font = `${bold ? "600 " : ""}12px ${SANS}`;
  return c.measureText(text).width + 12;
}

function meterWidth(c: Ctx, m: CastMember): number {
  if (!m.working && !m.waiting) return 0;
  c.font = `600 11px ${SANS}`;
  return 8 + (Math.min(m.working, 4) + Math.min(m.waiting, 8)) * 7 + 4 + c.measureText(`${m.working} / ${m.waiting}`).width;
}

/** Offsets a tag may move by, nearest first: sideways up to 72, down up to 48, up a little. */
const NUDGES: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let dx = -72; dx <= 72; dx += 4) for (let dy = -12; dy <= 48; dy += 3) out.push([dx, dy]);
  return out.sort((a, b) => Math.hypot(a[0], a[1] * 1.4) - Math.hypot(b[0], b[1] * 1.4));
})();
const TAG_GAP = 2;

/**
 * Move tags apart so none covers another: top to bottom, each takes the nearest spot (sideways first, then down)
 * where it clears every tag already placed. Pure, so a test holds the promise for any office.
 */
export function spreadTags(tags: readonly TagRect[]): Map<string, TagRect> {
  const placed: TagRect[] = [];
  const out = new Map<string, TagRect>();
  const clear = (r: TagRect) =>
    placed.every((p) => r.x + r.w / 2 + TAG_GAP <= p.x - p.w / 2 || r.x - r.w / 2 >= p.x + p.w / 2 + TAG_GAP || r.y + r.h + TAG_GAP <= p.y || r.y >= p.y + p.h + TAG_GAP);
  for (const tag of [...tags].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let best: TagRect | null = null;
    for (const [dx, dy] of NUDGES) {
      const at = { ...tag, x: Math.min(SCENE_W - tag.w / 2 - 4, Math.max(tag.w / 2 + 4, tag.x + dx)), y: Math.min(SCENE_H - tag.h - 4, tag.y + dy) };
      if (clear(at)) {
        best = at;
        break;
      }
    }
    // Nowhere near is clear: slide down below whatever it hits until it is.
    if (best === null) {
      best = { ...tag };
      for (;;) {
        const at: TagRect = best;
        const hit = placed.find((p) => !(at.x + at.w / 2 + TAG_GAP <= p.x - p.w / 2 || at.x - at.w / 2 >= p.x + p.w / 2 + TAG_GAP || at.y + at.h + TAG_GAP <= p.y || at.y >= p.y + p.h + TAG_GAP));
        if (hit === undefined) break;
        best = { ...at, y: hit.y + hit.h + TAG_GAP };
      }
    }
    placed.push(best);
    out.set(tag.id, best);
  }
  return out;
}

/** The load chip under a tag: a green square per job being worked on, an amber one per waiting (up to 8), and "w / n". */
function meter(c: Ctx, x: number, y: number, m: CastMember) {
  if (!m.working && !m.waiting) return;
  const show = Math.min(m.waiting, 8);
  const w0 = Math.min(m.working, 4);
  const hot = m.waiting >= 10;
  c.font = `600 11px ${SANS}`;
  const txt = `${m.working} / ${m.waiting}`;
  const tw = c.measureText(txt).width;
  const W = 8 + (w0 + show) * 7 + 4 + tw;
  const bx = Math.round(x - W / 2);
  const by = Math.round(y);
  c.fillStyle = A.tag;
  roundRect(c, bx, by, W, 16, 6);
  c.fill();
  c.strokeStyle = hot ? A.tagHot : A.tagEdge;
  c.lineWidth = 1;
  c.stroke();
  let cx = bx + 5;
  for (let i = 0; i < w0; i++) {
    c.fillStyle = A.green;
    c.fillRect(cx, by + 5, 5, 6);
    cx += 7;
  }
  for (let i = 0; i < show; i++) {
    c.fillStyle = A.amber;
    c.fillRect(cx, by + 5, 5, 6);
    cx += 7;
  }
  c.fillStyle = hot ? A.hot : A.inkSoft;
  c.fillText(txt, cx + 2, by + 12);
}

function bubble(c: Ctx, text: string, x: number, y: number, col: string) {
  c.font = `13px ${SANS}`;
  const w = Math.min(260, c.measureText(text).width) + 30;
  const h = 22;
  const bx = Math.round(Math.max(6, Math.min(SCENE_W - 6 - w, x - w / 2)));
  const by = Math.round(y - h);
  c.fillStyle = A.bubbleShade;
  roundRect(c, bx, by + 2, w, h, 6);
  c.fill();
  c.fillStyle = A.bubble;
  roundRect(c, bx, by, w, h, 6);
  c.fill();
  c.beginPath();
  c.moveTo(x - 4, by + h);
  c.lineTo(x + 4, by + h);
  c.lineTo(x, by + h + 6);
  c.closePath();
  c.fill();
  c.fillStyle = col;
  roundRect(c, bx + 6, by + 6, 10, 10, 2);
  c.fill();
  c.fillStyle = A.ink;
  c.save();
  c.beginPath();
  c.rect(bx, by, w - 6, h);
  c.clip();
  c.fillText(text, bx + 22, by + 15.5);
  c.restore();
}

/** Where each member's tag sits at 1x: under its figure, or on its desk when nobody stands there. */
export function tagAnchor(m: CastMember, walkers: ReadonlyMap<string, Walker>): [number, number] {
  if (empty(m)) {
    const p = P(m.desk[0] + 0.5, m.desk[1] + 0.5);
    return [p[0] * 2, p[1] * 2 + 4];
  }
  const p = P(...standOf(m, walkers));
  return [p[0] * 2, p[1] * 2 + 6];
}

/** The whole frame: the room, the art back to front, envelopes, night, then tags, meters and bubbles on top. */
export function drawScene(c: Ctx, k: number, room: CanvasImageSource | null, state: SceneState): TagRect[] {
  const { t } = state;
  c.imageSmoothingEnabled = false;
  T(c, k, 1, 0, 0, 1, 0, 0);
  c.fillStyle = A.page;
  c.fillRect(0, 0, SCENE_W, SCENE_H);
  if (room !== null) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(room, 0, 0);
  }
  T(c, k, 2, 0, 0, 2, 0, 0);
  for (const it of items(state)) it.fn(c);
  for (const e of state.flights) {
    const u = Math.min(1, (t - e.t0) / e.dur);
    envelope(c, e.a[0] + (e.b[0] - e.a[0]) * u, e.a[1] + (e.b[1] - e.a[1]) * u - Math.sin(Math.PI * u) * 34);
  }
  T(c, k, 1, 0, 0, 1, 0, 0);
  const hr = state.hour;
  const dark = hr < 6 ? 0.3 : hr < 8 ? (0.3 * (8 - hr)) / 2 : hr < 19 ? 0 : hr < 21 ? (0.3 * (hr - 19)) / 2 : 0.3;
  if (dark > 0) {
    const room2 = [up(P(0, 14), 62), up(P(0, 0), 62), up(P(18, 0), 62), up(P(18, 14), -5), up(P(0, 14), -5)].map((q) => [q[0] * 2, q[1] * 2] as [number, number]);
    poly(c, room2, nightWash(dark));
  }
  c.textBaseline = "alphabetic";
  // Every tag with its meter, then moved apart so none covers another (the rubric's hard stop: no overlap).
  const wanted: TagRect[] = state.members.map((m) => {
    const [x, y] = tagAnchor(m, state.walkers);
    const loaded = m.working + m.waiting > 0;
    return { id: m.id, x, y, w: Math.max(labelWidth(c, tagWords(m), state.selected === m.id), meterWidth(c, m)), h: loaded ? 37 : 18 };
  });
  const texAt = P(state.tex.pos[0], state.tex.pos[1]);
  wanted.push({ id: "tex", x: texAt[0] * 2, y: texAt[1] * 2 + 6, w: labelWidth(c, "Tex", true), h: 18 });
  const moved = spreadTags(wanted);
  const tags: TagRect[] = [];
  for (const m of state.members) {
    const at = moved.get(m.id)!;
    label(c, tagWords(m), at.x, at.y, {
      swipe: m.status === "offline",
      mark: m.status === "paused" ? A.amber : null,
      muted: empty(m),
      bold: state.selected === m.id,
    });
    meter(c, at.x, at.y + 21, m);
    tags.push(at);
  }
  {
    const at = moved.get("tex")!;
    label(c, "Tex", at.x, at.y, { color: A.tex, bold: true });
  }
  for (const m of state.members) {
    const v = state.walkers.get(m.id);
    if (v?.bubble && t < v.until) {
      const p = P(v.pos[0], v.pos[1]);
      bubble(c, v.bubble, p[0] * 2, p[1] * 2 - 60, "shirt" in m.look ? m.look.shirt : m.look.shell);
    }
  }
  if (state.tex.bubble && t < state.tex.until) {
    const p = P(state.tex.pos[0], state.tex.pos[1]);
    bubble(c, state.tex.bubble, p[0] * 2, p[1] * 2 - 58, A.tex);
  }
  return tags;
}

/** The mockup's closing card over the canvas (a replayed day), or nothing. */
export function drawCard(c: Ctx, k: number, title: string, line: string) {
  T(c, k, 1, 0, 0, 1, 0, 0);
  c.fillStyle = A.bubbleShade;
  roundRect(c, 330, 274, 460, 110, 16);
  c.fill();
  c.fillStyle = A.bubble;
  roundRect(c, 330, 270, 460, 110, 16);
  c.fill();
  c.fillStyle = A.ink;
  c.font = `30px ${SERIF}`;
  c.textAlign = "center";
  c.fillText(title, 560, 315, 440);
  c.fillStyle = A.inkSoft;
  c.font = `16px ${SANS}`;
  c.fillText(line, 560, 348, 440);
  c.textAlign = "left";
}

/** A figure's head on the 1x plane, where envelopes leave and land. */
export function headOf(pos: readonly [number, number]): [number, number] {
  const p = P(pos[0], pos[1]);
  return [p[0], p[1] - 18];
}

/**
 * Which member a press at (x, y) on the 1x plane means: a tag it lands in, else the nearest head within reach, as
 * the mockup's click. Null for empty floor.
 */
export function hitTest(x: number, y: number, members: readonly CastMember[], walkers: ReadonlyMap<string, Walker>, tags: readonly TagRect[]): string | null {
  for (const tag of [...tags].reverse()) if (x >= tag.x - tag.w / 2 && x <= tag.x + tag.w / 2 && y >= tag.y && y <= tag.y + tag.h) return tag.id;
  let best: string | null = null;
  let bd = Infinity;
  for (const m of members) {
    const q = empty(m) ? P(m.desk[0] + 0.5, m.desk[1] + 0.5) : P(...standOf(m, walkers));
    const d = Math.hypot(x - q[0] * 2, (y - (q[1] * 2 - 22)) * 0.7);
    if (d < 44 && d < bd) {
      bd = d;
      best = m.id;
    }
  }
  return best;
}

/** What a screen reader hears for the whole floor. */
export function sceneWords(members: readonly CastMember[]): string {
  return `The office: ${members.map(memberWords).join(". ")}.`;
}

/** Draw one member's figure large, for the bottleneck card's avatar (48 by 48 at 2x). */
export function drawAvatar(c: Ctx, k: number, m: CastMember, t: number) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  T(c, k, 1.5, 0, 0, 1.5, 24 - 1.5 * OX, 43 - 1.5 * OY);
  drawPerson(c, m, [0, 0], false, t, false);
}
