/** The measures the chart's planner and its cards both keep to, so a card is exactly as tall as the room planned for it. */
import { layout } from "../../../../design/tokens";

/** The head of a card: the face and the title. */
export const HEAD = 42;
export const FACE = 26;
/** A line of areas, a line under one (what waits, a supporting metric), and the air under the last. */
export const LINE = 30;
export const SUB = 24;
export const FOOT = 7;
export const TAPE_TALL = 25;
export const RING = 18;
/** Between a card's edge and its tape, and between two strips on one line. */
export const INSET = 7;
/** The one line the positions with no area share. */
export const REST = 36;
/** What a title may be wide, in the order tried; the narrow ones are for a small window. */
export const WIDTHS = { roomy: [238, 212], tight: [199], tightColor: [190] } as const;
/** Below this many points of window the narrow cards are used, as the list beside the chart is. */
export const TIGHT_UNDER = 860;

/** The smallest the words may be drawn, as a share of their own size. A bigger company runs off the edge instead. */
export const LEAST = 0.7;
export const LARGEST = 1.15;
/** The air round the chart, and what the key and the zoom buttons take at the foot. */
export const EDGE = 24;
export const TOOLS = 60;
/** The same on a phone, where what the drawings mean stands over the key. */
export const PHONE_TOOLS = 80;
/** What the side panel takes off the chart when it opens. */
export const PANEL = layout.asideWidth;
