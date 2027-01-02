/**
 * The drawn icons of the settings rows: Context's own icons and the built-in
 * folders' (`contextIcons/drawings.ts`, `jobIcons/geometry.ts`), plus the few
 * things only a settings row names, drawn by the same brush (approved by the
 * owner on the settings board, 2026-12-22: "we should have custom drawn icons
 * for everything").
 *
 * Data only; `SettingsIcon.tsx` draws them.
 */
import { ICONS } from "../../files/contextIcons/drawings";
import { arc, circle, drawnStrokes, jobStrokes, placeStrokes, type DrawnStroke, type Point, type Stroke } from "../../files/jobIcons/geometry";

const rect = (x: number, y: number, w: number, h: number): Point[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y - 2]];

/** What only a settings row draws. */
const OWN = {
  // Four boxes: the apps.
  grid: [rect(18, 18, 25, 25), rect(57, 18, 25, 25), rect(18, 57, 25, 25), rect(57, 57, 25, 25)],
  folder: [[[14, 78], [14, 24], [40, 24], [50, 35], [86, 35], [86, 78], [12, 78]]],
  // Context Cloud, beside a workspace's other home, the laptop.
  cloud: [[...arc(31, 58, 17, 17, 95, 250, 6), ...arc(50, 41, 20, 20, 195, 335, 7), ...arc(71, 58, 15, 17, 285, 440, 6), [30, 75]]],
  // A doorway and the way through it.
  out: [[[56, 20], [82, 20], [82, 80], [56, 80]], [[62, 50], [16, 50]], [[33, 32], [15, 50], [33, 68]]],
  bug: [
    [...arc(50, 55, 21, 27, -90, 270, 16)],
    [[50, 40], [50, 80]],
    [[37, 27], [29, 14]],
    [[63, 27], [71, 14]],
    [[28, 46], [12, 38]],
    [[72, 46], [88, 38]],
    [[28, 66], [12, 76]],
    [[72, 66], [88, 76]],
  ],
  smile: [circle(50, 50, 34), [[39, 40], [39, 46]], [[61, 40], [61, 46]], arc(50, 54, 17, 14, 15, 165, 6)],
} satisfies Record<string, readonly Stroke[]>;

/** Context's own icons a settings row uses, by the row's word for them. */
const FROM_CONTEXT = {
  person: "person",
  people: "people",
  organization: "people",
  sun: "sun",
  moon: "moon",
  pencil: "pencil",
  chat: "chat",
  link: "link",
  phone: "phone",
  home: "house",
  clock: "clock",
  plugin: "puzzle",
  mail: "mail",
  key: "key",
  bell: "bell",
  device: "laptop",
  video: "film",
  shield: "shield",
  card: "card",
  plus: "plus",
  book: "book",
  search: "search",
  note: "page",
  camera: "camera",
} as const;

/** The built-in folders' drawings a settings row uses. */
const FROM_JOBS = { globe: "website", archive: "archive", mic: "meetings", drive: "data", projects: "projects", areas: "areas", bots: "bots" } as const;

export type SettingsIconName = keyof typeof OWN | keyof typeof FROM_CONTEXT | keyof typeof FROM_JOBS | "trash";

const has = <T extends object>(table: T, name: PropertyKey): name is keyof T => Object.hasOwn(table, name);

/** The strokes of one settings icon. */
export function settingsStrokes(name: SettingsIconName): readonly DrawnStroke[] {
  if (name === "trash") return placeStrokes("trash");
  if (has(FROM_JOBS, name)) return jobStrokes(FROM_JOBS[name]);
  if (has(FROM_CONTEXT, name)) {
    const icon = FROM_CONTEXT[name];
    return drawnStrokes(`icon:${icon}`, icon, ICONS[icon]!);
  }
  return drawnStrokes(`settings:${name}`, name, OWN[name]);
}

/** Every icon a settings row can name. */
export const SETTINGS_ICONS = [
  ...Object.keys(OWN),
  ...Object.keys(FROM_CONTEXT),
  ...Object.keys(FROM_JOBS),
  "trash",
] as readonly SettingsIconName[];

/** The icon that goes by `id`, its own name or the built-in folder it draws, so a list of apps names none of them. */
export const settingsIconFor = (id: string): SettingsIconName | undefined =>
  SETTINGS_ICONS.find((name) => name === id || (has(FROM_JOBS, name) && FROM_JOBS[name] === id));
