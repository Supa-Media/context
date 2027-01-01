/**
 * Where every card and line of the chart goes (Seyi's approved mock, 2026-12-25). The top position is over its team;
 * each team is columns of cards hung from one line. Many arrangements are tried, and the one that reads largest in the
 * window wins. Where even that would be too small to read, the shortest one that fits across does, and the rest is a
 * scroll away. Pure.
 */
import { cardKey, type Branch, type ChartCard } from "./forest";
import { EDGE, HEAD, LEAST, REST, TIGHT_UNDER, TOOLS, WIDTHS } from "./sizes";

export type Point = readonly [x: number, y: number];
export interface Placed {
  readonly key: string;
  readonly card: ChartCard;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface Plan {
  readonly nodes: readonly Placed[];
  /** Each a run of points a pencil goes through. */
  readonly lines: readonly (readonly Point[])[];
  readonly w: number;
  readonly h: number;
  /** How wide a card is. */
  readonly wide: number;
}

/** How tall a card is when it is `wide` wide. */
export type TallOf = (card: ChartCard, wide: number) => number;

/** Below a card, between two columns, from a column's line to its cards, one level further in, and between a card and its team. */
const GAP = 11;
const STEP = 13;
const LEAD = 9;
const IN = 9;
const DROP = 34;
const HANG = 16;

interface Row {
  readonly card: ChartCard;
  readonly depth: number;
  readonly h: number;
  /** Its height and the air below, more where its fold button hangs. */
  readonly tall: number;
}
interface Group {
  readonly branch: Branch;
  readonly rows: readonly Row[];
  readonly tall: number;
  readonly kids: readonly Group[];
}

/** A branch with every height worked out once, so trying an arrangement is only adding up. */
function group(branch: Branch, wide: number, tallOf: TallOf): Group {
  const kids = branch.kids.map((kid) => group(kid, wide, tallOf));
  const h = branch.card.kind === "rest" ? REST : tallOf(branch.card, wide);
  const own: Row = { card: branch.card, depth: 0, h, tall: h + GAP + (branch.card.kind === "seat" && branch.card.team > 0 ? 8 : 0) };
  const rows = [own, ...kids.flatMap((kid) => kid.rows.map((row) => ({ ...row, depth: row.depth + 1 })))];
  return { branch, rows, tall: rows.reduce((sum, row) => sum + row.tall, 0), kids };
}

function columns(groups: readonly Group[], most: number): Row[][] {
  const cols: { rows: Row[]; tall: number }[] = [];
  for (const each of groups) {
    const last = cols[cols.length - 1];
    if (last !== undefined && last.tall + each.tall <= most) {
      last.rows.push(...each.rows);
      last.tall += each.tall;
    } else cols.push({ rows: [...each.rows], tall: each.tall });
  }
  return cols.map((col) => col.rows);
}

class Sheet {
  nodes: Placed[] = [];
  lines: Point[][] = [];
  constructor(readonly wide: number) {}
  put(card: ChartCard, x: number, y: number, w: number, h: number) {
    this.nodes.push({ key: cardKey(card), card, x, y, w, h });
  }
  colWide(rows: readonly Row[]) {
    return LEAD + this.wide + rows.reduce((most, row) => Math.max(most, row.depth), 0) * IN;
  }
  across(cols: readonly (readonly Row[])[]) {
    return cols.reduce((sum, rows) => sum + this.colWide(rows) + STEP, -STEP);
  }
  /** Columns of cards hung from one line at `top`; each has its own line down the left. Answers where those are. */
  hang(cols: readonly (readonly Row[])[], left: number, top: number, first: number): number[] {
    let x = left;
    return cols.map((rows) => {
      const spine = x + 1;
      const from: Point[] = [[spine, top]];
      let y = top + first;
      for (const row of rows) {
        const nx = x + LEAD + row.depth * IN;
        const at = y + Math.min(row.h, HEAD) / 2;
        const [sx, sy] = from[row.depth]!;
        this.put(row.card, nx, y, this.wide, row.h);
        this.lines.push([[sx, sy], [sx, at], [nx, at]]);
        from[row.depth] = [sx, at];
        from[row.depth + 1] = [nx + 5, y + row.h];
        y += row.tall;
      }
      x += this.colWide(rows) + STEP;
      return spine;
    });
  }
}

/** One top position and everyone under it, its left edge at `left`. Answers where it ends on the right. */
function tree(sheet: Sheet, root: Group, left: number, most: number, stack: boolean): number {
  const { wide } = sheet;
  const rootTall = root.rows[0]!.h;
  // Beside the top card rather than under it, where one closed line costs nothing.
  const aside = root.kids.find((kid) => kid.branch.card.kind === "rest" && !kid.branch.card.open);
  const teams = root.kids.filter((kid) => kid !== aside);
  // A folded team counts as large as it was, so folding it doesn't send its card across the chart.
  const small = teams.filter(({ branch: { card }, rows }) => card.kind === "rest" || (stack && (card.kind === "seat" && card.folded ? card.team + 1 : rows.length) <= 2));
  const [top, bus] = [rootTall + DROP, rootTall + DROP / 2];
  const ends: Point[] = [];
  let x = left;
  for (const kid of teams) {
    if (small.includes(kid)) continue;
    const cols = columns(kid.kids, most);
    const w = Math.max(wide, cols.length === 0 ? 0 : sheet.across(cols));
    const mid = x + w / 2;
    const h = kid.rows[0]!.h;
    const low = top + h;
    sheet.put(kid.branch.card, mid - wide / 2, top, wide, h);
    ends.push([mid, top]);
    if (cols.length > 0) {
      const spines = sheet.hang(cols, x + (w - sheet.across(cols)) / 2, low + HANG, 12);
      sheet.lines.push([[mid, low], [mid, low + HANG]], [[Math.min(mid, spines[0]!), low + HANG], [Math.max(mid, spines[spines.length - 1]!), low + HANG]]);
    }
    x += w + STEP;
  }
  if (small.length > 0) {
    const cols = columns(small, most);
    for (const spine of sheet.hang(cols, x, bus, DROP / 2)) ends.push([spine, bus]);
    x += sheet.across(cols) + STEP;
  }
  const right = Math.max(x - STEP, left + wide);
  const mid = (left + right) / 2;
  if (ends.length > 0) {
    const xs = [mid, ...ends.map((end) => end[0])];
    sheet.lines.push([[mid, rootTall], [mid, bus]], [[Math.min(...xs), bus], [Math.max(...xs), bus]], ...ends.filter((end) => end[1] > bus).map((end): Point[] => [[end[0], bus], end]));
  }
  sheet.put(root.branch.card, mid - wide / 2, 0, wide, rootTall);
  if (aside === undefined) return right;
  const at = mid + wide / 2 + 28;
  sheet.put(aside.branch.card, at, 3, wide - 20, REST);
  sheet.lines.push([[mid + wide / 2, HEAD / 2], [at, HEAD / 2]]);
  return Math.max(right, at + wide - 20);
}

/** Puts a card that hangs from nobody where the chart above it ends soonest. */
function tuck(sheet: Sheet, card: ChartCard, h: number, right: number) {
  const { wide } = sheet;
  let best: Point | null = null;
  for (const x of [0, ...sheet.nodes.map((node) => node.x)]) {
    if (x + wide > Math.max(right, wide)) continue;
    // Wide enough to clear the line that runs down beside the next column.
    const y = sheet.nodes.reduce((low, node) => (node.x < x + wide + STEP && node.x + node.w > x - STEP ? Math.max(low, node.y + node.h + DROP) : low), 0);
    if (best === null || y < best[1] || (y === best[1] && x > best[0] + wide / 2)) best = [x, y];
  }
  sheet.put(card, best?.[0] ?? 0, best?.[1] ?? 0, wide, h);
}

function arrange(trees: readonly Group[], loose: number | null, wide: number, most: number, stack: boolean): Plan {
  const sheet = new Sheet(wide);
  const [leads, alone] = [trees.filter((each, i) => i === 0 || each.kids.length > 0), trees.filter((each, i) => i > 0 && each.kids.length === 0)];
  let right = -STEP * 2;
  for (const each of leads) right = tree(sheet, each, right + STEP * 2, most, stack);
  for (const each of alone) tuck(sheet, each.branch.card, each.rows[0]!.h, right);
  if (loose !== null) tuck(sheet, { kind: "loose" }, loose, right);
  return { nodes: sheet.nodes, lines: sheet.lines, w: Math.max(right, wide), h: Math.max(0, ...sheet.nodes.map((node) => node.y + node.h)), wide };
}

export interface PlanInput {
  readonly forest: readonly Branch[];
  /** Areas nobody runs are drawn on a card of their own. */
  readonly loose: boolean;
  readonly tallOf: TallOf;
  readonly look: "rings" | "color";
  /** The room the chart has, with no panel open. */
  readonly box: { readonly width: number; readonly height: number };
}

const TALLEST = [200, 260, 300, 340, 380, 420, 470, 520, 580, 640, 720, 800, 1000, 1300];

export function planChart({ forest, loose, tallOf, look, box }: PlanInput): Plan {
  const [width, height] = [box.width - EDGE, box.height - EDGE - TOOLS];
  let best: { plan: Plan; worth: number } | null = null;
  for (const wide of box.width < TIGHT_UNDER ? (look === "rings" ? WIDTHS.tight : WIDTHS.tightColor) : WIDTHS.roomy) {
    const trees = forest.map((branch) => group(branch, wide, tallOf));
    const looseTall = loose ? tallOf({ kind: "loose" }, wide) : null;
    for (const stack of [false, true])
      for (const most of TALLEST) {
        const plan = arrange(trees, looseTall, wide, most, stack);
        const across = width / plan.w;
        const scale = Math.min(1.1, across, height / plan.h);
        const worth = scale >= LEAST ? scale : across >= LEAST ? LEAST - 0.01 - plan.h / 1e5 : across - 1;
        // A later arrangement has to be clearly better: the first ones are the neatest.
        if (best === null || worth > best.worth + (worth > LEAST ? 0.03 : 0)) best = { plan, worth };
      }
  }
  return best!.plan;
}
