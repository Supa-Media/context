/**
 * The frame's interface text is the interface face (`fonts.body`): on the web
 * editor `--lp-body` is the note's reading face, which the header, the
 * stopped card and the gap were drawn in before.
 *
 * Pinned comments on a live mock (`pins.ts`): the Comment button in the
 * frame's header, comment mode's ring and pill, the teardrop pins and the
 * numbered list under the frame. Colours come from the palette, as the
 * comment margin's do (`comments/styles.ts`); the web editor is the only
 * surface that draws a live mock, so nothing here crosses the web view's
 * bridge.
 */

import type { Colors } from "../../../design/theme";

export type PinPalette = Pick<Colors, "accent" | "accentDim" | "surface" | "text" | "text2" | "muted" | "line" | "warn" | "warnText" | "warnWash" | "rowSelected">;

/** Narrow panes and touch screens: the phone's header, button and copy. */
const PHONE = "@media (max-width: 459px), (pointer: coarse)";

export function mockPinStyles(colors: PinPalette, font: string | undefined): string {
  const family = font ? `font-family: ${font};` : "";
  return `
${font ? `.cm-lp-mock-head, .cm-lp-mock-stopped, .cm-lp-mock-loading, .cm-lp-mock-gap { font-family: ${font}; }` : ""}
.cm-lp-mock-stage { position: relative; }
.cm-lp-mock-toggle {
  margin-left: auto;
  display: inline-flex; align-items: center; gap: 6px;
  height: 26px; padding: 0 9px;
  border: 1px solid ${colors.line}; border-radius: 6px;
  background: ${colors.surface}; color: ${colors.text};
  ${family} font-size: 12px; font-weight: 600; cursor: pointer;
}
.cm-lp-mock-toggle.is-on { background: ${colors.accent}; border-color: ${colors.accent}; color: ${colors.surface}; }
.cm-lp-mock-kbd {
  min-width: 16px; height: 16px; padding: 0 3px; box-sizing: border-box;
  border: 1px solid currentColor; border-radius: 4px; opacity: 0.8;
  font: 600 10px/14px ${font ?? "inherit"}; text-align: center;
}
.cm-lp-mock.is-commenting { border-color: ${colors.accent}; }
.cm-lp-mock-pins { position: absolute; inset: 0; z-index: 2; cursor: crosshair; box-shadow: inset 0 0 0 2px ${colors.accent}; }
.cm-lp-mock-pins[hidden] { display: none; }
.cm-lp-mock-hint {
  position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
  padding: 6px 12px; border-radius: 999px; white-space: nowrap; pointer-events: none;
  background: ${colors.text}; color: ${colors.surface};
  ${family} font-size: 12px; font-weight: 600;
}
.cm-lp-mock-hint-narrow { display: none; }
.cm-lp-pin, .cm-lp-pin-badge {
  width: 22px; height: 22px; box-sizing: border-box; padding: 0;
  display: grid; place-items: center;
  border-radius: 11px 11px 11px 3px;
  background: ${colors.accent}; color: ${colors.surface};
  ${family} font-size: 11.5px; font-weight: 700; line-height: 1;
}
.cm-lp-pin {
  position: absolute; transform: translate(0, -100%); transform-origin: 0 100%;
  border: 2px solid ${colors.surface}; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  cursor: pointer;
}
.cm-lp-pin.is-stale, .cm-lp-pin-badge.is-stale { background: ${colors.warn}; }
.cm-lp-pin.is-selected { transform: translate(0, -100%) scale(1.15); box-shadow: 0 0 0 4px ${colors.accentDim}, 0 1px 3px rgba(0, 0, 0, 0.25); }
.cm-lp-pin.is-draft { opacity: 0.85; }
.cm-lp-pin-list { display: flex; flex-direction: column; gap: 2px; padding-top: 8px; ${family} }
.cm-lp-pin-list[hidden] { display: none; }
.cm-lp-pin-row {
  display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 10px; align-items: start;
  padding: 8px; border-radius: 8px; cursor: pointer;
}
.cm-lp-pin-row.is-selected { background: ${colors.rowSelected}; }
.cm-lp-pin-row:focus-visible { outline: 2px solid ${colors.accent}; outline-offset: -2px; }
.cm-lp-pin-when { color: ${colors.muted}; font-size: 11.5px; }
.cm-lp-pin-changed { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.cm-lp-pin-pill { padding: 2px 8px; border-radius: 999px; background: ${colors.warnWash}; color: ${colors.warnText}; font-size: 11px; font-weight: 600; }
.cm-lp-pin-still {
  position: relative; width: 72px; height: 44px; padding: 0; flex-shrink: 0;
  border: 1px solid ${colors.line}; border-radius: 6px; background: ${colors.surface}; cursor: pointer;
}
.cm-lp-pin-still-dot { position: absolute; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 4px; background: ${colors.warn}; }
.cm-lp-pin-help { color: ${colors.muted}; font-size: 12px; }
.cm-lp-pin-draft { cursor: default; }
${PHONE} {
  .cm-lp-mock-head { height: 42px; }
  .cm-lp-mock-toggle { height: 34px; padding: 0 12px; font-size: 14px; }
  .cm-lp-mock-kbd, .cm-lp-pin-help { display: none; }
  .cm-lp-mock-hint-wide { display: none; }
  .cm-lp-mock-hint-narrow { display: inline; }
  .cm-lp-pin-row { min-height: 44px; }
}
`;
}
