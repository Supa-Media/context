/**
 * Where everything sits on the homepage's stage (`StoryPage.web`), in stage
 * units: a 1440 by 900 board on a wide screen and a 390 wide one on a phone,
 * each scaled to fit. The boxes are `[left, top, width, height]`.
 */
export type Box = readonly [number, number, number, number];
export type CardName = "win" | "rec" | "meet" | "note" | "sheet" | "dialog" | "comment" | "find";
type Text = readonly [left: number, top: number, width: number, headingSize: number, align?: "center"];
type Cluster = readonly [x: number, y: number, radius: number, name: string, labelAbove?: true];

export type Board = {
  readonly width: number;
  readonly height: number;
  /** How big a square is drawn, against the wide board. */
  readonly dot: number;
  readonly cards: Readonly<Record<CardName, Box>>;
  readonly texts: readonly Text[];
  /** The bars of sound: from, to, middle, half their height. */
  readonly wave: Box;
  readonly wordTop: number;
  readonly endTop: number;
  /** The AI tools round your notes; the second is the middle. */
  readonly clusters: readonly Cluster[];
  /** The two people typing, inside the note's card. */
  readonly cursors: readonly (readonly [number, number])[];
  /** How much of the meeting note shows after each line of it, in percent. */
  readonly noteLines: readonly number[];
};

export const WIDE: Board = {
  width: 1440,
  height: 900,
  dot: 1,
  cards: {
    win: [130, 446, 1180, 740],
    rec: [96, 432, 342, 167],
    meet: [800, 362, 540, 307],
    note: [580, 150, 820, 575],
    sheet: [76, 236, 880, 383],
    dialog: [590, 116, 470, 462],
    comment: [800, 610, 530, 130],
    find: [220, 296, 1000, 526],
  },
  texts: [
    [130, 112, 1180, 72, "center"],
    [96, 176, 1200, 92],
    [96, 230, 440, 84],
    [1010, 262, 360, 76],
    [96, 280, 420, 84],
    [220, 116, 1000, 100],
    [96, 590, 600, 88],
  ],
  wave: [478, 760, 516, 74],
  wordTop: 250,
  endTop: 540,
  clusters: [
    [330, 270, 95, "Claude"],
    [720, 360, 170, "your notes"],
    [1130, 250, 120, "ChatGPT"],
    [1090, 640, 130, "Gemini"],
    [560, 150, 60, "any other tool", true],
  ],
  cursors: [
    [296, 298],
    [384, 528],
  ],
  noteLines: [0, 18, 28, 43, 60, 72, 81, 100],
};

export const PHONE: Board = {
  width: 390,
  height: 740,
  dot: 0.62,
  cards: {
    win: [0, 456, 390, 640],
    rec: [20, 190, 350, 171],
    meet: [20, 414, 350, 325],
    note: [15, 262, 360, 511],
    sheet: [15, 270, 360, 295],
    dialog: [15, 262, 360, 280],
    comment: [15, 556, 360, 88],
    find: [20, 262, 350, 517],
  },
  texts: [
    [20, 92, 350, 41],
    [20, 84, 350, 32],
    [20, 84, 350, 46],
    [20, 100, 350, 50],
    [20, 84, 350, 50],
    [20, 84, 350, 47],
    [20, 562, 350, 46],
  ],
  wave: [32, 358, 387, 18],
  wordTop: 270,
  endTop: 400,
  clusters: [
    [90, 170, 40, "Claude"],
    [200, 300, 78, "your notes", true],
    [315, 160, 46, "ChatGPT"],
    [310, 470, 56, "Gemini"],
    [80, 450, 34, "any other tool"],
  ],
  cursors: [
    [209, 268],
    [254, 358],
  ],
  noteLines: [0, 16, 25, 47, 64, 75, 84, 100],
};

/** The widest screen that gets the phone's board. The stylesheet's breakpoint is the same number. */
export const PHONE_MAX = 760;

/** Cards with a picture of their own for the phone. */
const PHONE_PICTURES: ReadonlySet<CardName> = new Set(["win", "meet", "note", "sheet", "find"]);

/**
 * Under `/assets/`, which the router always gives to the app: `/home/win.webp` reads as a page of a workspace
 * named home, and was a 404. The offline shell keeps `/assets/` files for good, so new pictures need a new folder.
 */
export const pictureOf = (card: CardName, phone: boolean) =>
  `/assets/home-1/${card}${phone && PHONE_PICTURES.has(card) ? "-m" : ""}.webp`;

/** The cards the squares land on in each part. The second part is sound and the last is the map. */
export const PARTS: readonly (readonly CardName[] | null)[] = [
  ["win"],
  null,
  ["note"],
  ["sheet"],
  ["dialog", "comment"],
  ["find"],
  null,
];

/** What the squares write between two parts, a stroke at a time, on a 100 by 100 board: the app's hand-drawn icons. */
export const ICONS: readonly (readonly string[])[] = [
  // Microphone
  [
    "M50 8 C39 7 33 16 33 26 L34 42 C34 52 41 59 50 59 C60 59 67 51 67 41 L66 25 C66 15 60 8 48 9",
    "M18 42 C19 64 32 76 51 76 C69 76 81 63 82 43",
    "M50.5 76 L51 93",
    "M34 93.5 L68 92.5",
  ],
  // Note
  [
    "M20 12 C34 10 48 9 60 10 C68 15 75 21 79 29 C81 49 81 70 79 89 C61 93 38 93 21 90 C18 65 19 36 21 7",
    "M60 6 C59 14 58 22 59 30 C66 31 73 30 80 29",
    "M35 52 C46 51 57 51 66 51.5",
    "M34 68 C43 67 53 68 61 68.5",
  ],
  // Sheet
  [
    "M8 19 C33 16 60 16 87 18 C90 38 90 62 87 82 C62 85 36 85 12 82 C10 60 11 38 13 13",
    "M9 41 C36 39 62 40 91 39.5",
    "M50 18 C49 40 49 62 48.5 83",
  ],
  // People
  [
    "M37 15 C27 15 21 23 21 32 C21 42 28 49 37 49 C47 49 53 41 53 32 C53 22 46 14 35 16",
    "M8 89 C9 70 20 60 37 60 C55 60 65 70 66 89",
    "M64 17 C75 16 82 23 82 33 C82 42 76 48 66 49",
    "M75 61 C86 65 92 74 93 88",
  ],
  // Search
  [
    "M44 12 C26 11 12 25 12 43 C12 61 26 74 43 74 C61 74 74 60 74 43 C74 25 61 11 41 13",
    "M66 66 C74 74 82 82 91 91",
  ],
  // Plug
  [
    "M36 7 C35 15 35 23 35.5 32",
    "M65 6 C66 15 65 23 64.5 32",
    "M19 34 C40 32 61 33 82 33.5",
    "M27 34 C26 54 33 68 50 68 C68 68 75 53 74 34",
    "M50 68 C51 77 49 86 50 95",
  ],
];

/** Where an icon is drawn: left, top, scale. */
export const iconPlace = (board: Board): readonly [number, number, number] =>
  board === PHONE ? [board.width / 2 - 100, 290, 2] : [board.width / 2 - 190, 270, 3.8];

/** The same "random" numbers every visit, so the page always draws the same way. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

export type Point = readonly [number, number];
export type Thread = { from: Point; to: Point; bow: number };

/** The map of tools: dots in loose clusters tied together with thread, like the app's own live map. */
export function threadMap(board: Board): { dots: Point[]; threads: Thread[] } {
  const random = seeded(11);
  const dots: Point[] = [];
  const threads: Thread[] = [];
  board.clusters.forEach(([x, y, radius], index) => {
    const count = index === 1 ? 46 : index === 4 ? 14 : 24;
    const own: Point[] = [];
    const crowded = (p: Point) => own.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < radius * 0.16);
    for (let i = 0; i < count; i++) {
      let place: Point;
      let tries = 0;
      do {
        const angle = random() * Math.PI * 2;
        const out = Math.sqrt(random()) * 0.72 * radius;
        place = [x + Math.cos(angle) * out * 1.15, y + Math.sin(angle) * out];
      } while (tries++ < 30 && crowded(place));
      own.push(place);
    }
    own.forEach((from, i) => {
      const near = own
        .map((o, j) => ({ j, away: Math.hypot(o[0] - from[0], o[1] - from[1]) }))
        .sort((a, b) => a.away - b.away)
        .slice(1, 4);
      for (const { j } of near) {
        if (j > i || random() < 0.3) threads.push({ from, to: own[j]!, bow: (random() - 0.5) * radius * 0.22 });
      }
    });
    dots.push(...own);
  });
  return { dots, threads };
}
