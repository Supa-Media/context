import { ICONS } from "../../../console/files/contextIcons/drawings";
import { arc, circle, drawnStrokes, jobStrokes, placeStrokes, type Point, type Stroke } from "../../../console/files/jobIcons/geometry";
import { settingsStrokes, type SettingsIconName } from "../../../console/settings/rows/settingsDrawings";
import { quietStrokes } from "../quietIcons";
import type { IconName } from "./names";

/**
 * The drawings of the icon set, in the hand of the folders' icons: points on a
 * 100 box, walked by one brush (`jobIcons/geometry.ts`). Approved by Dev,
 * 2026-12-24 (SUPA-337), replacing the ruled set drawn from rectangles.
 *
 * An icon the app already draws somewhere (a Context icon, a settings row's, a
 * built-in folder's) is that same drawing; only what nothing else draws is
 * drawn here.
 */

/** One stroke as it is drawn: a path on the 100 box, and how much thicker than the rest it is. */
export interface IconStroke {
  d: string;
  weight: 1 | 1.5 | 2;
}

/** A dab of the brush, for a dot. */
interface Dab {
  dot: Point;
  weight: 1.5 | 2;
}
type Mark = Stroke | Dab;

/** A line through the points, given as x, y, x, y. */
const L = (...at: number[]): Point[] => at.reduce<Point[]>((points, x, i) => (i % 2 === 0 ? [...points, [x, at[i + 1]!]] : points), []);
/** A rectangle, closed a little past its corner as a hand closes one. */
const R = (x: number, y: number, w: number, h: number): Point[] => L(x, y, x + w, y, x + w, y + h, x, y + h, x, y - 2);
const D = (x: number, y: number): Dab => ({ dot: [x, y], weight: 1.5 });
const B = (x: number, y: number): Dab => ({ dot: [x, y], weight: 2 });
/** A small circle, drawn a little past where it began. */
const sc = (x: number, y: number, r: number) => circle(x, y, r, -100, 372, 7);

const COG = Array.from({ length: 7 }, (_, tooth) => {
  const at = (angle: number, r: number): Point => [50 + r * Math.cos((angle * Math.PI) / 180), 50 + r * Math.sin((angle * Math.PI) / 180)];
  const start = at(tooth * 60 - 14, 38);
  return tooth === 6 ? [start] : [start, at(tooth * 60 + 14, 38), at(tooth * 60 + 20, 27), at(tooth * 60 + 40, 27)];
}).flat();

const CLOUD: Point[] = [...arc(31, 58, 17, 17, 95, 250, 6), ...arc(50, 41, 20, 20, 195, 335, 7), ...arc(71, 58, 15, 17, 285, 440, 6), [30, 75]];

const OWN: Partial<Record<IconName, readonly Mark[]>> = {
  panelLeft: [R(14, 20, 72, 60), L(37, 20, 37, 80)],
  panelRight: [R(14, 20, 72, 60), L(63, 20, 63, 80)],
  mic: [[[37, 30], [41, 14], [50, 9], [59, 14], [63, 30], [62, 46], [50, 56], [38, 46], [37, 28]], [[19, 46], [27, 68], [50, 77], [73, 68], [81, 46]], L(50, 78, 50, 92)],
  grid: [R(15, 15, 25, 25), R(61, 15, 25, 25), R(15, 61, 25, 25), R(61, 61, 25, 25)],
  people: [circle(36, 32, 14, -100, 375, 9), arc(36, 86, 25, 28, 180, 360, 7), arc(70, 33, 12, 13, -110, 110, 5), [[76, 62], [88, 70], [92, 86]]],
  group: [circle(50, 30, 13, -100, 375, 9), arc(50, 86, 24, 28, 180, 360, 7), B(17, 40), B(83, 40), [[9, 72], [14, 62]], [[91, 72], [86, 62]]],
  calendar: [R(15, 22, 70, 62), L(15, 43, 85, 43), L(34, 11, 34, 26), L(66, 11, 66, 26), B(50, 64)],
  globe: [circle(50, 50, 36), L(14, 50, 86, 50), [[50, 14], [66, 50], [50, 86], [34, 50], [50, 14]]],
  link: [[[46, 38], [56, 24], [74, 17], [86, 30], [78, 48], [64, 58]], [[54, 62], [44, 77], [26, 84], [14, 70], [22, 52], [36, 42]], L(39, 61, 61, 39)],
  signOut: [L(46, 18, 16, 18, 16, 82, 46, 82), L(38, 50, 86, 50), L(67, 31, 87, 50, 67, 69)],
  tag: [L(12, 50, 38, 20, 88, 20, 88, 80, 38, 80, 12, 50), B(37, 50)],
  minus: [L(16, 50, 84, 50)],
  close: [L(25, 25, 75, 75), L(75, 25, 25, 75)],
  chevronLeft: [L(62, 20, 33, 50, 62, 80)],
  chevronRight: [L(38, 20, 67, 50, 38, 80)],
  chevronUp: [L(20, 63, 50, 34, 80, 63)],
  chevronDown: [L(20, 38, 50, 67, 80, 38)],
  arrowLeft: [L(86, 50, 16, 50), L(42, 24, 15, 50, 42, 76)],
  arrowRight: [L(14, 50, 84, 50), L(58, 24, 85, 50, 58, 76)],
  arrowUp: [L(50, 86, 50, 16), L(24, 42, 50, 15, 76, 42)],
  stop: [R(28, 28, 44, 44)],
  expand: [L(57, 43, 82, 18), L(58, 17, 83, 17, 83, 42), L(43, 57, 18, 82), L(17, 58, 17, 83, 42, 83)],
  openTab: [L(48, 28, 18, 28, 18, 84, 74, 84, 74, 54), L(46, 56, 84, 17), L(58, 16, 85, 16, 85, 43)],
  more: [D(20, 50), D(50, 50), D(80, 50)],
  folderPlus: [[[12, 80], [12, 22], [39, 22], [49, 33], [88, 33], [88, 80], [10, 80]], L(50, 45, 50, 69), L(38, 57, 62, 57)],
  compose: [L(48, 20, 17, 20, 17, 84, 81, 84, 81, 54), L(42, 60, 46, 46, 76, 15, 87, 26, 57, 56, 42, 60)],
  table: [R(14, 20, 72, 60), L(14, 41, 86, 41), L(50, 20, 50, 80)],
  copy: [R(38, 38, 46, 46), L(25, 62, 16, 62, 16, 16, 62, 16, 62, 25)],
  tray: [L(50, 12, 50, 54), L(31, 37, 50, 56, 69, 37), L(14, 60, 14, 84, 86, 84, 86, 60)],
  constellation: [L(16, 66, 42, 30, 84, 74), B(16, 66), B(42, 30), B(84, 74)],
  liveMap: [sc(24, 64, 11), sc(74, 24, 10), sc(76, 78, 9), L(33, 55, 64, 32), L(37, 67, 64, 75)],
  exchange: [L(14, 33, 82, 33), L(65, 15, 84, 33, 65, 50), L(86, 68, 18, 68), L(35, 51, 16, 68, 35, 86)],
  undo: [[[18, 40], [50, 30], [74, 44], [80, 76]], L(22, 15, 18, 40, 43, 48)],
  redo: [[[82, 40], [50, 30], [26, 44], [20, 76]], L(78, 15, 82, 40, 57, 48)],
  reply: [[[16, 42], [58, 42], [78, 52], [84, 82]], L(40, 17, 15, 42, 40, 67)],
  brackets: [L(40, 16, 24, 16, 24, 84, 40, 84), L(60, 16, 76, 16, 76, 84, 60, 84)],
  bulletList: [L(36, 24, 86, 24), L(36, 50, 86, 50), L(36, 76, 86, 76), D(15, 24), D(15, 50), D(15, 76)],
  numberList: [L(46, 26, 88, 26), L(46, 72, 88, 72), L(12, 20, 21, 13, 21, 41), [[11, 62], [20, 56], [27, 64], [12, 85], [29, 85]]],
  checkCircle: [circle(50, 50, 36), L(33, 51, 46, 64, 68, 37)],
  attach: [[[86, 46], [50, 84], [24, 82], [16, 58], [52, 18], [70, 19], [70, 36], [40, 65]]],
  heading: [L(24, 16, 24, 84), L(76, 16, 76, 84), L(24, 50, 76, 50)],
  bold: [[[28, 50], [58, 49], [68, 34], [57, 17], [28, 17], [28, 83], [62, 83], [74, 66], [60, 50]]],
  italic: [L(40, 17, 76, 17), L(24, 83, 60, 83), L(59, 17, 41, 83)],
  keyboardHide: [R(12, 14, 76, 44), D(30, 30), D(50, 30), D(70, 30), L(36, 44, 64, 44), L(36, 74, 50, 88, 64, 74)],
  gear: [COG, D(50, 50)],
  filter: [L(14, 26, 86, 26), L(28, 50, 72, 50), L(41, 74, 59, 74)],
  share: [L(50, 62, 50, 15), L(30, 33, 50, 13, 70, 33), L(18, 48, 18, 84, 82, 84, 82, 48)],
  eye: [[[10, 50], [28, 30], [50, 23], [72, 30], [90, 50], [72, 70], [50, 77], [28, 70], [10, 50]], B(50, 50)],
  play: [L(28, 16, 82, 50, 28, 84, 28, 14)],
  pause: [L(34, 18, 34, 82), L(66, 18, 66, 82)],
  speaker: [L(12, 38, 26, 38, 48, 20, 48, 80, 26, 62, 12, 62, 12, 36), [[67, 31], [80, 50], [67, 69]]],
  sort: [L(26, 84, 26, 17), L(11, 33, 26, 16, 41, 33), L(54, 28, 88, 28), L(54, 52, 78, 52), L(54, 76, 68, 76)],
  collapse: [R(14, 20, 72, 60), L(36, 37, 64, 37)],
  lock: [R(22, 46, 56, 38), [[34, 46], [34, 30], [42, 17], [58, 17], [66, 30], [66, 46]]],
  lockOpen: [R(14, 46, 56, 38), [[56, 46], [56, 28], [64, 16], [78, 16], [86, 28], [86, 40]]],
  mailOpen: [L(14, 44, 50, 14, 86, 44, 86, 84, 14, 84, 14, 42), L(14, 46, 50, 68, 86, 46)],
  info: [circle(50, 50, 36), L(50, 48, 50, 69), D(49.5, 32)],
  sliders: [L(12, 32, 54, 32), sc(66, 32, 11), L(78, 32, 88, 32), L(12, 70, 22, 70), sc(34, 70, 11), L(46, 70, 88, 70)],
  cloud: [CLOUD],
  cloudCheck: [CLOUD, L(38, 55, 48, 64, 64, 46)],
  cloudUp: [CLOUD, L(50, 88, 50, 53), L(38, 63, 50, 51, 62, 63)],
  bellOff: [...ICONS.bell, L(16, 16, 86, 86)],
  keyboard: [R(10, 24, 80, 52), D(28, 42), D(43, 42), D(58, 42), D(72, 42), L(34, 60, 66, 60)],
  mouse: [[[50, 12], [70, 20], [73, 50], [70, 80], [50, 88], [30, 80], [27, 50], [30, 20], [52, 12]], L(50, 28, 50, 42)],
  touch: [circle(50, 50, 35), B(50, 50)],
  backspace: [L(12, 50, 34, 24, 88, 24, 88, 76, 34, 76, 12, 50), L(50, 40, 70, 60), L(70, 40, 50, 60)],
  enter: [L(82, 18, 82, 60, 18, 60), L(40, 38, 17, 60, 40, 82)],
};

/** The same drawing as one of Context's own icons. */
const FROM_CONTEXT: Partial<Record<IconName, string>> = {
  search: "search",
  plus: "plus",
  check: "check",
  pin: "pin",
  file: "page",
  clock: "clock",
  book: "book",
  bell: "bell",
  bellOn: "bell",
  pencil: "pencil",
  key: "key",
  person: "person",
  mail: "mail",
  chat: "chat",
  phone: "phone",
  laptop: "laptop",
  moon: "moon",
  sun: "sun",
  card: "card",
  plugin: "puzzle",
  sparkle: "sparkle",
  home: "house",
};

/** The same drawing as a settings row's. */
const FROM_SETTINGS: Partial<Record<IconName, SettingsIconName>> = {
  folder: "folder",
  bug: "bug",
  smile: "smile",
  drive: "drive",
  archive: "archive",
};

/** Drawn filled as well as stroked. */
export const FILLED_ICONS: ReadonlySet<IconName> = new Set<IconName>(["stop", "bellOn"]);

const plain = (strokes: readonly { d: string }[]): IconStroke[] => strokes.map(({ d }) => ({ d, weight: 1 }));

function draw(name: IconName): readonly IconStroke[] {
  const own = OWN[name];
  if (own !== undefined) {
    const lines = own.filter((mark): mark is Stroke => !("dot" in mark));
    const dabs = own.filter((mark): mark is Dab => "dot" in mark);
    return [
      ...plain(drawnStrokes(`chrome:${name}`, name, lines)),
      ...dabs.map(({ dot: [x, y], weight }) => ({ d: `M${x} ${y}l${weight === 2 ? ".8" : ".6"} .4`, weight })),
    ];
  }
  const context = FROM_CONTEXT[name];
  if (context !== undefined) return plain(drawnStrokes(`icon:${context}`, context, ICONS[context]!));
  const settings = FROM_SETTINGS[name];
  if (settings !== undefined) return plain(settingsStrokes(settings));
  if (name === "trash") return plain(placeStrokes("trash"));
  if (name === "robot") return plain(jobStrokes("bots"));
  if (name === "cloudOff") return plain(quietStrokes("offline"));
  // A name with no drawing is an empty box inside a button that still says what it is; `icons.test.ts` walks the set.
  throw new Error(`icon "${name}" has no drawing`);
}

const drawn = new Map<IconName, readonly IconStroke[]>();

/** The strokes of one icon, worked out once. */
export function iconStrokes(name: IconName): readonly IconStroke[] {
  let strokes = drawn.get(name);
  if (strokes === undefined) {
    strokes = Object.freeze(draw(name));
    drawn.set(name, strokes);
  }
  return strokes;
}
