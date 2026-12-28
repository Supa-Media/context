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
import { areasType, darkColors, darkShadows, pointerType, radii } from "../../../design/tokens";

export type PinPalette = Pick<Colors, "accent" | "accentDim" | "surface" | "surface2" | "text" | "text2" | "muted" | "line" | "warn" | "warnText" | "warnWash" | "rowSelected" | "scrim" | "chipFill" | "primaryFill" | "primaryLabel"> &
  Partial<Pick<Colors, "pageSurface" | "lineStrong">>;

/** What a phone, and a letterboxed desktop, sit on full screen: the dark palette's well, whatever the app's theme. */
const BACKDROP = darkColors.well;

/** Narrow panes and touch screens: the phone's header, button and copy. */
const PHONE = "@media (max-width: 459px), (pointer: coarse)";

export function mockPinStyles(colors: PinPalette, font: string | undefined): string {
  const family = font ? `font-family: ${font};` : "";
  return `
${font ? `.cm-lp-mock-head, .cm-lp-mock-run-bar, .cm-lp-mock-stopped, .cm-lp-mock-loading, .cm-lp-mock-gap { font-family: ${font}; }` : ""}
.cm-lp-mock-stage { position: relative; }
.cm-lp-mock-state { margin-right: auto; }
.cm-lp-mock-toggle, .cm-lp-mock-expand, .cm-lp-mock-close {
  display: inline-flex; align-items: center; gap: 6px;
  height: 26px; padding: 0 9px;
  border: 1px solid ${colors.line}; border-radius: ${radii.sm}px;
  background: ${colors.surface}; color: ${colors.text};
  ${family} font-size: ${pointerType.meta}px; font-weight: 600; cursor: pointer;
}
.cm-lp-mock-toggle.is-on { background: ${colors.accent}; border-color: ${colors.accent}; color: ${colors.surface}; }
/* Run, and what it allows, between the header and a still mock (widget.ts). Its words never widen a phone's box. */
.cm-lp-mock-run-bar {
  display: flex; align-items: center; gap: 10px; box-sizing: border-box;
  width: 0; min-width: 100%; min-height: 40px; padding: 6px 12px;
  border-bottom: 1px solid ${colors.line}; background: ${colors.surface}; color: ${colors.text2};
  font-size: ${pointerType.meta}px; line-height: 1.35; cursor: default;
}
.cm-lp-mock-run {
  flex-shrink: 0; height: 26px; padding: 0 12px; border: 0; border-radius: ${radii.sm}px;
  background: ${colors.primaryFill}; color: ${colors.primaryLabel};
  ${family} font-size: ${pointerType.meta}px; font-weight: 600; cursor: pointer;
}
.cm-lp-mock-run:focus-visible { outline: 2px solid ${colors.accent}; outline-offset: 2px; }
.cm-lp-mock-still { pointer-events: none; }
.cm-lp-mock-kbd {
  min-width: 16px; height: 16px; padding: 0 3px; box-sizing: border-box;
  border: 1px solid currentColor; border-radius: 4px; opacity: 0.8;
  font: 600 10px/14px ${font ?? "inherit"}; text-align: center;
}
.cm-lp-mock-expand { width: 26px; padding: 0; justify-content: center; border-color: transparent; background: transparent; color: ${colors.muted}; }
.cm-lp-mock-expand:hover { background: ${colors.chipFill}; color: ${colors.text}; }
.cm-lp-mock-expand[hidden], .cm-lp-mock-close[hidden] { display: none; }
/* Desktop | Mobile (stage.ts): the app's segmented control (folderPage/Head.tsx ViewSwitch), at the header's size. */
.cm-lp-mock-devices { display: inline-flex; gap: 2px; padding: 2px; border-radius: ${radii.sm + 2}px; background: ${colors.chipFill}; }
.cm-lp-mock-device {
  height: 22px; padding: 0 9px; border: 0; border-radius: ${radii.sm}px; background: transparent;
  color: ${colors.muted}; ${family} font-size: ${pointerType.meta}px; font-weight: 500; cursor: pointer;
}
.cm-lp-mock-device:hover { color: ${colors.text2}; }
.cm-lp-mock-device.is-selected { background: ${colors.pageSurface ?? colors.surface}; color: ${colors.text}; font-weight: 600; }
/* The device's viewport, scaled (device.ts); a phone's bezel behind it. */
.cm-lp-mock-body[data-device="desktop"], .cm-lp-mock-body[data-device="mobile"] { max-height: none; overflow: hidden; }
.cm-lp-mock-body[data-device="mobile"] { background: transparent; }
/* Inline, a phone's box hugs the phone and its header, centred in the column (stage.ts), with no wide gutters. */
.cm-lp-mock.is-phone-inline:not(.is-fullscreen) { width: fit-content; max-width: 100%; margin-left: auto; margin-right: auto; }
.cm-lp-mock.is-phone-inline:not(.is-fullscreen) .cm-lp-mock-body { margin-left: auto; margin-right: auto; }
/* A fixed height= has no device to size the screen, so it fills the body. */
.cm-lp-mock-screen { height: 100%; overflow: hidden; background: ${colors.pageSurface ?? colors.surface}; }
.cm-lp-mock-phone { position: absolute; box-sizing: border-box; background: ${darkColors.well}; border: 1px solid ${colors.lineStrong ?? colors.line}; box-shadow: ${darkShadows.window}; pointer-events: none; }
.cm-lp-mock-count, .cm-lp-mock-panel { display: none; }
.cm-lp-mock.is-commenting { border-color: ${colors.accent}; }
.cm-lp-mock-backdrop { position: fixed; inset: 0; z-index: 2147483646; background: ${colors.scrim}; cursor: zoom-out; }
.cm-lp-mock-backdrop[hidden] { display: none; }
/* Full screen (fullscreen.ts): the same box over the whole window, in the top layer (a popover) where the browser
   has one, else fixed at the highest z-index; the list is a side panel while Comment is on. */
.cm-lp-mock.is-fullscreen {
  position: fixed; inset: 0; z-index: 2147483647;
  width: 100vw; height: 100vh; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0;
  display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr);
  border: 0; border-radius: 0; background: ${colors.surface}; color: ${colors.text}; overflow: hidden;
}
.cm-lp-mock.is-fullscreen::backdrop { background: ${BACKDROP}; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-stage { background: ${BACKDROP}; }
.cm-lp-mock.is-fullscreen.is-commenting { grid-template-columns: minmax(0, 1fr) 300px; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-head { grid-column: 1 / -1; height: 44px; padding: 0 12px 0 16px; background: ${colors.surface2}; cursor: default; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-name { font-size: ${pointerType.meta}px; color: ${colors.text2}; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-stage { grid-column: 1; grid-row: 2; min-height: 0; overflow: hidden; }
/* The stage fills the window under the bar; the device is laid out in it (device.ts fullLayout). */
.cm-lp-mock.is-fullscreen .cm-lp-mock-body { max-height: none; height: 100% !important; background: transparent; }
/* The Run bar takes a row of its own while the mock is still. */
.cm-lp-mock.is-fullscreen.is-resting { grid-template-rows: auto auto minmax(0, 1fr); }
.cm-lp-mock.is-fullscreen .cm-lp-mock-run-bar { grid-column: 1 / -1; grid-row: 2; }
.cm-lp-mock.is-fullscreen.is-resting .cm-lp-mock-stage { grid-row: 3; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-toggle { height: 30px; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-toggle:not(.is-on) { border-color: transparent; background: transparent; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-toggle:not(.is-on):hover { background: ${colors.chipFill}; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-count { display: inline; color: ${colors.muted}; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-toggle.is-on .cm-lp-mock-count { color: inherit; opacity: 0.75; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-close { position: relative; margin-left: 9px; border-color: transparent; background: transparent; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-close::before { content: ""; position: absolute; left: -5px; top: 4px; bottom: 4px; width: 1px; background: ${colors.line}; }
.cm-lp-mock.is-fullscreen .cm-lp-mock-close:hover { background: ${colors.chipFill}; }
.cm-lp-mock.is-fullscreen.is-commenting .cm-lp-mock-panel {
  display: flex; flex-direction: column; grid-column: 2; grid-row: 2; min-height: 0;
  background: ${colors.surface}; border-left: 1px solid ${colors.line}; ${family}
}
.cm-lp-mock.is-fullscreen.is-resting.is-commenting .cm-lp-mock-panel { grid-row: 3; }
.cm-lp-mock-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 40px; flex-shrink: 0; padding: 0 16px; font-size: ${pointerType.ui}px; font-weight: 600; color: ${colors.text}; }
.cm-lp-mock-panel-count { color: ${colors.muted}; font-weight: 500; }
.cm-lp-mock-panel-slot { flex: 1; min-height: 0; overflow: auto; }
.cm-lp-mock-panel .cm-lp-pin-list { padding: 0 8px 8px; font-size: ${pointerType.meta}px; }
.cm-lp-mock-panel-foot { flex-shrink: 0; padding: 12px 16px; border-top: 1px solid ${colors.line}; color: ${colors.muted}; font-size: ${pointerType.label}px; }
.cm-lp-mock-grab, .cm-lp-mock-panel-tap, .cm-lp-mock-panel-peek, .cm-lp-mock-panel .cm-lp-pin-help { display: none; }
.cm-lp-mock.is-fullscreen:focus { outline: none; }
.cm-lp-mock-pins { position: absolute; inset: 0; z-index: 2; cursor: crosshair; box-shadow: inset 0 0 0 2px ${colors.accent}; }
.cm-lp-mock-pins[hidden] { display: none; }
.cm-lp-mock-hint {
  position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
  padding: 6px 12px; border-radius: ${radii.pill}px; white-space: nowrap; pointer-events: none;
  background: ${colors.text}; color: ${colors.surface};
  ${family} font-size: ${pointerType.meta}px; font-weight: 600;
}
.cm-lp-mock-hint-narrow { display: none; }
.cm-lp-pin, .cm-lp-pin-badge {
  width: 22px; height: 22px; box-sizing: border-box; padding: 0;
  display: grid; place-items: center;
  border-radius: ${radii.card}px ${radii.card}px ${radii.card}px 3px;
  background: ${colors.accent}; color: ${colors.surface};
  ${family} font-size: ${pointerType.label}px; font-weight: 700; line-height: 1;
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
  padding: 8px; border-radius: ${radii.sm}px; cursor: pointer;
}
.cm-lp-pin-row.is-selected { background: ${colors.rowSelected}; }
.cm-lp-pin-row:focus-visible { outline: 2px solid ${colors.accent}; outline-offset: -2px; }
.cm-lp-pin-when { color: ${colors.muted}; font-size: ${pointerType.label}px; }
.cm-lp-pin-changed { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.cm-lp-pin-pill { padding: 2px 8px; border-radius: ${radii.pill}px; background: ${colors.warnWash}; color: ${colors.warnText}; font-size: ${pointerType.label}px; font-weight: 600; }
.cm-lp-pin-still {
  position: relative; width: 72px; height: 44px; padding: 0; flex-shrink: 0;
  border: 1px solid ${colors.line}; border-radius: ${radii.sm}px; background: ${colors.surface}; cursor: pointer;
}
.cm-lp-pin-still-dot { position: absolute; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 4px; background: ${colors.warn}; }
.cm-lp-pin-help { color: ${colors.muted}; font-size: ${pointerType.meta}px; }
.cm-lp-pin-draft { cursor: default; }
${PHONE} {
  /* Each control keeps its words on one line; when a phone's column cannot hold them all, they wrap to a second row (N-H1). */
  .cm-lp-mock-head { height: auto; min-height: 42px; flex-wrap: wrap; row-gap: 6px; padding-top: 4px; padding-bottom: 4px; box-sizing: border-box; }
  .cm-lp-mock-head > * { flex-shrink: 0; white-space: nowrap; }
  .cm-lp-mock-toggle, .cm-lp-mock-expand, .cm-lp-mock-close { height: 34px; padding: 0 12px; font-size: ${pointerType.ui}px; }
  .cm-lp-mock-expand { width: 34px; padding: 0; }
  .cm-lp-mock.is-fullscreen, .cm-lp-mock.is-fullscreen.is-commenting {
    background: ${colors.surface2};
    grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto;
  }
  .cm-lp-mock.is-fullscreen.is-resting, .cm-lp-mock.is-fullscreen.is-resting.is-commenting { grid-template-rows: auto auto minmax(0, 1fr) auto; }
  .cm-lp-mock-run { height: 44px; padding: 0 16px; font-size: ${pointerType.ui}px; }
  .cm-lp-mock-device { height: 30px; padding: 0 12px; font-size: ${areasType.value}px; }
  .cm-lp-mock.is-fullscreen .cm-lp-mock-head { height: 52px; padding: env(safe-area-inset-top, 0) 12px 0 6px; box-sizing: content-box; }
  .cm-lp-mock.is-fullscreen .cm-lp-mock-state { display: none; }
  .cm-lp-mock.is-fullscreen .cm-lp-mock-name { margin-right: auto; }
  .cm-lp-mock.is-fullscreen .cm-lp-mock-close { order: -1; width: 40px; height: 40px; padding: 0; margin: 0; justify-content: center; }
  .cm-lp-mock.is-fullscreen .cm-lp-mock-close::before, .cm-lp-mock.is-fullscreen .cm-lp-mock-close .cm-lp-mock-label { display: none; }
  .cm-lp-mock.is-fullscreen .cm-lp-mock-close svg { width: 18px; height: 18px; }
  .cm-lp-mock.is-fullscreen .cm-lp-mock-toggle { height: 36px; border-radius: ${radii.card}px; }

  .cm-lp-mock.is-fullscreen.is-commenting .cm-lp-mock-panel {
    grid-column: 1; grid-row: 3; height: 40vh; border-left: 0; border-radius: ${radii.tile}px ${radii.tile}px 0 0;
    box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.12);
  }
  .cm-lp-mock.is-fullscreen.is-resting.is-commenting .cm-lp-mock-panel { grid-row: 4; }
  .cm-lp-mock.is-fullscreen.is-commenting .cm-lp-mock-panel.is-peek { height: 64px; }
  .cm-lp-mock-grab {
    display: block; flex-shrink: 0; width: 68px; height: 20px; margin: 0 auto; padding: 8px 16px;
    border: 0; background: ${colors.line}; background-clip: content-box; border-radius: ${radii.card}px; cursor: pointer;
  }
  .cm-lp-mock-panel-head { height: auto; padding: 4px 18px 8px; font-size: ${pointerType.lede}px; }
  .cm-lp-mock-panel-count, .cm-lp-mock-panel-foot { display: none; }
  .cm-lp-mock-panel-tap { display: inline; color: ${colors.muted}; font-size: ${pointerType.ui}px; font-weight: 400; }
  .cm-lp-mock-panel .cm-lp-pin-list { font-size: ${pointerType.lede}px; }
  .cm-lp-mock-panel.is-peek .cm-lp-mock-panel-peek { display: inline; }
  .cm-lp-mock-panel.is-peek .cm-lp-mock-panel-tap, .cm-lp-mock-panel.is-peek .cm-lp-mock-panel-slot { display: none; }
  .cm-lp-mock-kbd, .cm-lp-pin-help { display: none; }
  .cm-lp-mock-hint-wide { display: none; }
  .cm-lp-mock-hint-narrow { display: inline; }
  .cm-lp-pin-row { min-height: 44px; }
}
`;
}
