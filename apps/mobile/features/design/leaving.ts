/**
 * A popup leaving at the quick speed (UI guide, section 6): the browser's half
 * is `leaving.web.ts`. On iOS and Android a popup is a platform `Modal`, which
 * fades itself out, so there is nothing to leave behind here and nothing to
 * clear when the next one arrives.
 */
export type LeavingLayer = "popup" | "line" | "veil";

export function leaveBehind(
  _node: unknown,
  _how: { layer?: LeavingLayer; to?: string; part?: { find: (within: HTMLElement) => Element | null; to?: string; fades?: boolean } } = {},
): void {}

export function arriveAlone(_layer: "popup" | "line", _keepDimming = false): number | null {
  return null;
}
