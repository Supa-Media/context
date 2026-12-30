/**
 * The stylesheet of the wide pane's thread popover (`popover.ts`, `popoverDom.ts`)
 * and the selection toolbar (`seltool.ts`): the mock's `.cw`, `.cmsg`, `.seltool`
 * and their neighbours, prefixed `.cm-` and drawn in the same palette
 * `styles.ts` takes. The shared parts (avatars, problems, the point's colour
 * from `.cm-cmt-point`) are in `styles.ts` and this file uses their classes.
 * (No backticks in the CSS comments: this is a template literal.)
 */

import type { Colors } from "../../../design/theme";
import type { CommentPalette } from "./styles";
import { MARGIN_CARD_PX as CARD, MARGIN_PX as MARGIN } from "./model";
import { radii } from "../../../design/tokens/radii";
import { motion } from "../../../design/tokens/motion";
import { darkShadows, lightShadows } from "../../../design/tokens/shadows";
import { themeOfGround } from "../mockFrame/host";
import { pointerType as typeScale } from "../../../design/tokens/typeScale";

/** What the wide pane adds to the marks' palette: the menus' paper, for the selection bar. */
export type PopoverPalette = CommentPalette & Pick<Colors, "menuSurface">;

export function popoverStyles(colors: PopoverPalette, font: string | undefined): string {
  return `
.cm-cw, .cm-seltool { font-family: ${font}; text-align: left; }
.cm-cw {
  position: absolute; z-index: 21; box-sizing: border-box;
  width: min(420px, calc(100% - 8px));
  display: flex; flex-direction: column;
  font-size: ${typeScale.ui}px; line-height: 1.4; color: ${colors.text};
  background: ${colors.surface}; border: 1px solid ${colors.line}; border-radius: ${radii.popup}px;
  box-shadow: 0 8px 28px rgba(0,0,0,0.12), 0 1px 3px rgba(0,0,0,0.08);
  animation: cm-pop ${motion.layoutMs}ms ${motion.ease};
}
.cm-cw [hidden] { display: none !important; }
:where(.cm-cw) button { font: inherit; cursor: pointer; border: 0; background: transparent; color: inherit; }
.cm-cw button:focus-visible, .cm-seltool button:focus-visible { outline: 2px solid ${colors.accent}; outline-offset: 1px; }
.cm-cwh { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 10px; border-bottom: 1px solid ${colors.line}; }
.cm-cti { width: 22px; height: 22px; display: grid; place-items: center; color: ${colors.accent}; flex-shrink: 0; }
.cm-cti svg { width: 16px; height: 16px; }
.cm-cwt { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.2; }
.cm-cwt b { font-size: ${typeScale.ui}px; }
.cm-ctsub { font-size: ${typeScale.label}px; color: ${colors.muted}; }
.cm-ctsub:empty { display: none; }
.cm-cwx { width: 28px; height: 28px; padding: 0; border-radius: ${radii.sm}px; display: grid; place-items: center; color: ${colors.accent}; }
.cm-cwx svg { width: 16px; height: 16px; }
.cm-cwx:hover { background: ${colors.chipFill}; }
.cm-btn { padding: 4px 10px; border-radius: ${radii.sm}px; font-weight: 600; font-size: ${typeScale.meta}px; }
.cm-btn-pri { background: ${colors.primaryFill}; color: ${colors.primaryLabel}; }
.cm-cw .cm-btn-sec { padding: 3px 9px; border: 1px solid ${colors.lineStrong}; color: ${colors.text}; }
.cm-btn-sec:hover { background: ${colors.chipFill}; }
.cm-cw .cm-btn-danger { padding: 3px 9px; border: 1px solid ${colors.lineStrong}; color: ${colors.critText}; }
.cm-btn-danger:hover { background: ${colors.chipFill}; }
.cm-cwlog { max-height: 200px; overflow: auto; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; }
.cm-cwlog:empty { display: none; }
.cm-cmsg { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 8px; align-items: start; font-size: ${typeScale.ui}px; flex-shrink: 0; }
.cm-cmsg > .cm-cmt-av { margin-top: 1px; }
.cm-cmsg-main { min-width: 0; }
.cm-cwho { display: flex; align-items: baseline; gap: 6px; line-height: 1.3; }
.cm-cwho b { font-size: ${typeScale.meta}px; font-weight: 600; }
.cm-cdel { margin-left: auto; padding: 0 4px; font-size: ${typeScale.label}px; color: ${colors.muted}; }
.cm-cdel:hover { color: ${colors.critText}; }
@media (hover: hover) {
  .cm-cdel { opacity: 0; }
  .cm-cmsg:hover .cm-cdel, .cm-cdel:focus-visible { opacity: 1; }
}
.cm-cbody { color: ${colors.text2}; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere; }
.cm-at { color: ${colors.accent}; font-weight: 600; }
.cm-cav { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: ${typeScale.label}px; font-weight: 600; flex-shrink: 0; }
.cm-cav-tex { background: transparent; }
.cm-cconfirm { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: space-between; margin-top: 6px; font-size: ${typeScale.meta}px; color: ${colors.text2}; }
.cm-cconfirm-acts { display: flex; gap: 6px; margin-left: auto; }
.cm-cacts { display: flex; gap: 6px; margin-top: 6px; }
.cm-cdone { font-size: ${typeScale.label}px; color: ${colors.okText}; margin-top: 4px; font-weight: 600; }
.cm-cwresolved { font-size: ${typeScale.meta}px; color: ${colors.okText}; }
.cm-cwerr { color: ${colors.critText}; }
.cm-cwstep { display: flex; align-items: center; gap: 6px; font-size: ${typeScale.meta}px; }
.cm-spin { width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0; border: 2px solid ${colors.line}; border-top-color: ${colors.accent}; animation: cm-spin ${motion.breathMs}ms linear infinite; }
.cm-shimmer {
  background: linear-gradient(90deg, ${colors.muted} 0%, ${colors.text} 40%, ${colors.muted} 80%);
  background-size: 200% 100%; -webkit-background-clip: text; background-clip: text;
  color: transparent; animation: cm-sh ${motion.breathMs * 2}ms linear infinite;
}
.cm-cw .cm-cmt-problem { padding: 0 10px 6px; }
.cm-mention {
  display: flex; flex-direction: column; margin: 8px 8px 0; padding: 4px; max-height: 220px; overflow: auto;
  background: ${colors.surface}; border: 1px solid ${colors.line}; border-radius: ${radii.card}px;
  box-shadow: 0 8px 28px rgba(0,0,0,0.12), 0 1px 3px rgba(0,0,0,0.08);
}
.cm-mention[hidden] { display: none; }
.cm-mopt {
  display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 0 8px; border-radius: ${radii.sm}px;
  font-size: ${typeScale.meta}px; color: ${colors.text}; text-align: left;
}
.cm-mopt:hover:not(.cm-mopt-no), .cm-mopt.cm-mopt-act { background: ${colors.chipFill}; }
.cm-mname { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cm-mhint { margin-left: auto; display: flex; align-items: center; gap: 4px; flex-shrink: 0; font-size: ${typeScale.label}px; color: ${colors.muted}; }
.cm-mhint svg { width: 12px; height: 12px; }
.cm-mhint-no { color: ${colors.critText}; }
.cm-mopt-no { cursor: default; }
.cm-mopt-none { box-sizing: border-box; padding: 6px 8px; line-height: 1.35; color: ${colors.muted}; overflow-wrap: anywhere; }
.cm-mopt-no .cm-mname { color: ${colors.muted}; font-weight: 500; }
.cm-mopt-no .cm-cmt-av { opacity: 0.55; }
.cm-mention .cm-cav { width: 18px; height: 18px; font-size: 10px; }
.cm-mention .cm-cmt-av { width: 18px; height: 18px; font-size: 9px; }
@media (pointer: coarse) {
  .cm-mopt { min-height: 44px; font-size: ${typeScale.lede}px; gap: 12px; }
  .cm-mhint { font-size: ${typeScale.ui}px; }
  .cm-mention .cm-cav, .cm-mention .cm-cmt-av { width: 28px; height: 28px; font-size: ${typeScale.meta}px; }
}
.cm-cwfield { position: relative; flex: 1; min-width: 0; overflow: hidden; display: flex; }
.cm-cwmirror {
  position: absolute; left: 0; top: 0; bottom: 0; display: flex; align-items: center; white-space: pre;
  pointer-events: none; color: transparent; font: inherit; font-size: ${typeScale.ui}px;
}
@media (pointer: coarse) { .cm-cwmirror { font-size: ${typeScale.body}px; } }
.cm-refused { text-decoration: underline wavy ${colors.critText}; text-underline-offset: 3px; }
.cm-cw .cm-refusal { margin: -2px 10px 10px; padding: 0; line-height: 1.35; }
.cm-refusal-hint { color: ${colors.muted}; }
.cm-refusal-tag { display: inline-block; max-width: 100%; vertical-align: bottom; overflow-wrap: anywhere; }
.cm-cwbox {
  display: flex; align-items: center; gap: 6px; box-sizing: border-box;
  margin: 8px; padding: 4px 4px 4px 10px;
  border: 1px solid ${colors.lineStrong}; border-radius: ${radii.control}px;
}
.cm-cwbox:focus-within { border-color: ${colors.accent}; }
.cm-cwin {
  flex: 1; min-width: 0; border: 0; background: transparent; outline: none;
  font: inherit; font-size: ${typeScale.ui}px; color: ${colors.text}; padding: 5px 0;
}
.cm-cwin::placeholder { color: ${colors.muted}; }
@media (pointer: coarse) { .cm-cwin { font-size: ${typeScale.body}px; } }
.cm-send {
  width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0;
  display: grid; place-items: center;
  background: ${colors.primaryFill}; color: ${colors.primaryLabel};
  transition: transform ${motion.quickMs}ms ${motion.ease};
}
.cm-send svg { width: 16px; height: 16px; }
.cm-send:disabled { background: transparent; border: 1px solid ${colors.lineStrong}; color: ${colors.muted}; cursor: default; }
.cm-send:not(:disabled):active { transform: scale(0.9); }
/* The comments margin (margin.ts): the text steps left and the threads live in a column on its right. */
.cm-scroller.cm-cmt-margin > .cm-content {
  padding-inline-start: max(0px, calc((100% - var(--lp-measure) * 1em - ${MARGIN}px) / 2)) !important;
  padding-inline-end: calc(max(0px, calc((100% - var(--lp-measure) * 1em - ${MARGIN}px) / 2)) + ${MARGIN}px) !important;
}
.cm-cw.cm-cw-margin { width: ${CARD}px; }
.cm-cw.cm-cw-dock { position: absolute; }
.cm-cmargin { position: absolute; top: 0; left: 0; width: 0; height: 0; z-index: 20; font-family: ${font}; }
.cm-cmargin-head {
  position: absolute; top: 8px; width: ${CARD}px; box-sizing: border-box;
  display: flex; align-items: center; justify-content: space-between;
  font-size: ${typeScale.meta}px; color: ${colors.muted};
}
.cm-cmargin-head b { color: ${colors.text}; font-weight: 600; }
.cm-cmargin-toggle {
  font: inherit; font-size: ${typeScale.label}px; cursor: pointer; color: ${colors.text2};
  border: 1px solid ${colors.line}; border-radius: ${radii.pill}px; padding: 2px 8px; background: ${colors.surface};
}
.cm-cmargin-toggle[aria-pressed="true"] { background: ${colors.chipFill}; }
.cm-cmini {
  position: absolute; width: ${CARD}px; box-sizing: border-box; text-align: left; cursor: pointer;
  font: inherit; font-size: ${typeScale.meta}px; line-height: 1.35; color: ${colors.text2};
  background: ${colors.surface}; border: 1px solid ${colors.line}; border-radius: ${radii.card}px; padding: 8px 10px;
  transition: top ${motion.layoutMs}ms ${motion.ease};
}
.cm-cmini:hover { border-color: ${colors.lineStrong}; }
.cm-cmini:focus-visible { outline: 2px solid ${colors.accent}; outline-offset: 1px; }
.cm-cmini-resolved { opacity: 0.7; }
.cm-cmini-who { display: flex; align-items: center; gap: 6px; margin-bottom: 2px; }
.cm-cmini-who b { color: ${colors.text}; font-weight: 600; }
.cm-cmini-who .cm-cmt-av { width: 18px; height: 18px; font-size: 9px; }
.cm-cmini-more { margin-left: auto; font-size: ${typeScale.label}px; color: ${colors.muted}; }
.cm-cmini-more + .cm-cmini-more { margin-left: 6px; }
.cm-cmini-res { color: ${colors.okText}; font-weight: 600; }
.cm-cmini-body { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.cm-mic {
  width: 30px; height: 30px; border-radius: 50%; flex-shrink: 0; display: grid; place-items: center;
  color: ${colors.accent};
}
.cm-mic svg { width: 16px; height: 16px; }
.cm-mic:hover { background: ${colors.chipFill}; }
.cm-mic[aria-pressed="true"] { background: ${colors.critText}; color: ${colors.surface}; }
.cm-cwin.cm-cwin-live { color: ${colors.text2}; }
.cm-cmt-point { color: ${colors.accent}; cursor: pointer; user-select: none; }
.cm-seltool {
  position: absolute; z-index: 20; box-sizing: border-box;
  display: flex; align-items: center; padding: 4px; white-space: nowrap;
  background: ${colors.menuSurface}; color: ${colors.text};
  border-radius: ${radii.control}px; box-shadow: ${(themeOfGround(colors.menuSurface) === "dark" ? darkShadows : lightShadows).bubble};
  font-size: ${typeScale.ui}px; line-height: 20px; animation: cm-pop ${motion.layoutMs}ms ${motion.ease};
}
/* Over a cell: about one row tall, so it covers one row and not two. */
.cm-seltool-cell { padding: 2px; }
.cm-seltool[hidden] { display: none; }
.cm-seltool-btn {
  height: 32px; padding: 0 10px; border: 0; border-radius: ${radii.sm}px; cursor: pointer;
  display: flex; align-items: center; gap: 8px;
  background: transparent; color: inherit; font: inherit;
}
.cm-seltool-btn:hover { background: ${colors.chipFill}; }
.cm-seltool-icon { width: 16px; height: 16px; flex: none; color: ${colors.accent}; }
.cm-seltool-line { width: 1px; height: 16px; margin: 0 2px; background: ${colors.line}; }
.cm-seltool kbd { font: inherit; font-size: ${typeScale.meta}px; color: ${colors.muted}; }
.cm-texbtn { display: inline-flex; }
@keyframes cm-spin { to { transform: rotate(360deg); } }
@keyframes cm-sh { to { background-position: -200% 0; } }
@keyframes cm-pop { from { transform: translateY(4px) scale(0.97); opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .cm-cw, .cm-seltool, .cm-spin, .cm-shimmer { animation: none; }
  .cm-cmini { transition: none; }
}
`;
}
