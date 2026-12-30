/**
 * The popover's geometry: how big each row is and where the box goes.
 *
 * Out of `Menu.web.tsx` because it is arithmetic the component reads rather
 * than anything it draws, and the box's declared size and the flip-above
 * decision are only as right as these numbers.
 */

import type { ViewStyle } from "react-native";
import type { MenuItem } from "../../console/files/menu";
import { space } from "../tokens/spacing";
import { menuIcon } from "./menuIcons";
import { MARGIN, type Box, type Anchor } from "./popoverPlacement";

/** Compact: this is a pointer target, and 44pt rows would make it a list. */
export const ROW_HEIGHT = 32;
/** The same row in a long menu, where rows at full height would not fit beside what they are about. */
export const TIGHT_ROW_HEIGHT = 30;
/** Past this many rows a pointer menu is a long one. */
const TIGHT_PAST = 8;

/** The small name over a group of rows. */
export const GROUP_NAME_HEIGHT = 26;

/** How tall a pointer row is in this menu. */
export const pointerRowHeight = (items: readonly unknown[]): number => (items.length > TIGHT_PAST ? TIGHT_ROW_HEIGHT : ROW_HEIGHT);
/**
 * The thumb target, and the floor rather than the aim: the padding takes an
 * ordinary single-line row past it, and this keeps a short label honest.
 */
export const TOUCH_ROW_MIN_HEIGHT = 44;
/** The air between two groups. Every row is already ruled off from the next, so a group needs no rule of its own. */
export const SEPARATOR_BLOCK = space.x2;
/** One line of the menu's title, set at `t.lede`. */
export const TITLE_LINE = 20;
/** The title above a menu's rows: its line, and the air above and below it. */
export const HEADING_BLOCK = space.x2 + TITLE_LINE + 6;
/** The muted second line under the heading, when there is one. */
export const HEADING_DETAIL_BLOCK = 18;
/** The back row a compact submenu page opens with, and the rule under it. */
export const BACK_ROW_BLOCK = TOUCH_ROW_MIN_HEIGHT + SEPARATOR_BLOCK;
/** The narrowest a compact menu is drawn: a thumb's worth of label beside its chevron. */
export const COMPACT_MIN_WIDTH = 240;
/** Above the first row and below the last. */
export const PADDING = 6;
/** Either side of a row's words; the lit row reaches `ROW_REACH` past them. */
export const PADDING_X = 14;
export const ROW_REACH = 8;
export const MIN_WIDTH = 250;
export const MAX_WIDTH = 340;
/**
 * Roughly the advance width of the 13px UI face, used to size the box to its
 * longest row. An estimate, and the only one here — but it decides the box's
 * declared `width`, so whatever it estimates is what the browser then lays out.
 * Placement stays exact even when the guess is generous.
 */
export const CHAR_WIDTH = 7;
/** The same for a compact menu, whose words are set at a phone's size. */
export const TOUCH_CHAR_WIDTH = 8;
export const ROW_CHROME = PADDING_X * 2;
/** The drawing in front of a row, and that plus the gap after it. */
export const ICON_SIZE = 16;
export const ICON_BLOCK = ICON_SIZE + 12;

/**
 * What a `detail` line adds to a row.
 *
 * `treeMeta` is 11px on a line of 15.4, plus the 2px gap above it, rounded up. It is a *measured* addition
 * rather than slack: `heightFor` decides the box's declared height and that
 * height is what the flip-above-the-pointer decision reads, so a row rendered
 * taller than it was measured is a menu that runs off the bottom of the window
 * rather than flipping.
 */
export const DETAIL_BLOCK = 18;

/**
 * The height one row occupies, which is not the same for every row.
 *
 * A touch row is a *minimum*: its padding takes an ordinary single-line row
 * past 44, so this is the floor and a row with a detail adds the detail's
 * block on top of it. The box scrolls rather than trusting these numbers past
 * its declared height, so they only need to be right enough to place the box.
 */
export function rowHeight(item: MenuItem<string>, height: number): number {
  if (item.groupName === true) return GROUP_NAME_HEIGHT;
  return height + (item.detail === undefined ? 0 : DETAIL_BLOCK);
}

/** Whether any row of this menu leads with a drawing, and so whether they all keep the room for one. */
export const hasIcons = (items: readonly MenuItem<string>[]): boolean => items.some((item) => item.leading !== undefined || menuIcon(item.id) !== undefined);

/** Where a compact menu's box is drawn wide: its widest row, at least `COMPACT_MIN_WIDTH`, inside the window. */
export function compactWidthFor(items: readonly MenuItem<string>[], viewWidth: number): number {
  return Math.max(0, Math.min(viewWidth - MARGIN * 2, Math.max(COMPACT_MIN_WIDTH, widthFor(items, TOUCH_CHAR_WIDTH))));
}

/** The heading a menu draws above its rows, or none when it has no title. */
export function headingFor(title: string | undefined, titleDetail: string | undefined): number {
  if (title === undefined) return 0;
  return HEADING_BLOCK + (titleDetail === undefined ? 0 : HEADING_DETAIL_BLOCK);
}

export function widthFor(items: readonly MenuItem<string>[], charWidth = CHAR_WIDTH): number {
  let widest = MIN_WIDTH;
  const gutter = hasIcons(items) ? ICON_BLOCK : 0;
  for (const item of items) {
    const chord = item.shortcut === undefined ? 0 : item.shortcut.length + 3;
    const chevron = item.items === undefined ? 0 : 2;
    // What the row is set to, at its right: measured with the label, or a long name and its count are both cut.
    const value = item.value === undefined ? 0 : item.value.length + 3;
    widest = Math.max(
      widest,
      (item.label.length + chord + chevron + value) * charWidth + ROW_CHROME + gutter,
    );
    // A detail sits under the label with none of the row's trailing furniture
    // beside it, so it is measured on its own. Wrapping is still allowed —
    // `MAX_WIDTH` wins, and the text is capped at two lines — but a sentence
    // that fits should not be broken to keep the box narrow.
    if (item.detail !== undefined) {
      widest = Math.max(widest, item.detail.length * charWidth + ROW_CHROME + gutter);
    }
  }
  return Math.min(MAX_WIDTH, Math.round(widest));
}

export function heightFor(items: readonly MenuItem<string>[], touch = false): number {
  const height = touch ? TOUCH_ROW_MIN_HEIGHT : pointerRowHeight(items);
  const rules = items.filter((item) => item.separatorBefore === true).length;
  const rows = items.reduce((total, item) => total + rowHeight(item, height), 0);
  return PADDING * 2 + rows + rules * SEPARATOR_BLOCK;
}

/** How far below the top of the box a given row's own top edge sits. */
export function offsetOfRow(items: readonly MenuItem<string>[], index: number): number {
  const height = pointerRowHeight(items);
  let offset = PADDING;
  for (let at = 0; at < index; at += 1) {
    if (items[at].separatorBefore === true) offset += SEPARATOR_BLOCK;
    offset += rowHeight(items[at], height);
  }
  if (items[index]?.separatorBefore === true) offset += SEPARATOR_BLOCK;
  return offset;
}

/**
 * `position: fixed` is web-only and absent from React Native's style type.
 *
 * A menu taller than the window is clamped to it by `place`, and the rows past the clamp scroll inside the box: without
 * `overflowY`, react-native-web's View clips them, and the bottom of a long list cannot be reached at all (Sayo,
 * 2026-12-08, on an area's Delegate menu: "i can't even scroll to see my own bots").
 */
export function fixedAt(box: Box): ViewStyle {
  return {
    position: "fixed",
    left: box.left,
    top: box.top,
    width: box.width,
    maxHeight: box.height,
    overflowY: "auto",
    overscrollBehavior: "contain",
  } as unknown as ViewStyle;
}

/**
 * Whether a scroll means "you are no longer pointing at this menu". A scroll of the page under the menu does; a scroll
 * of the menu's own list (`inside`, its open boxes) does not, or the first turn of the wheel on a long menu closes it.
 */
export function scrollDismisses(target: unknown, inside: readonly ({ contains: (node: never) => boolean } | null | undefined)[]): boolean {
  if (target === null || typeof target !== "object") return true;
  return !inside.some((box) => box !== null && box !== undefined && box.contains(target as never));
}

/** A button this close to the top is in the page's bar, which stays as it is while the page under it steps back. */
const TOP_BAR = 72;

/** Where a phone menu's page fade starts: under the button when that is in the top bar, or the whole page. */
export function fadeFrom(anchor: Anchor | undefined): { top: number } {
  const foot = anchor === undefined ? 0 : anchor.y + (anchor.height ?? 0);
  return { top: anchor?.height !== undefined && foot <= TOP_BAR ? foot : 0 };
}
