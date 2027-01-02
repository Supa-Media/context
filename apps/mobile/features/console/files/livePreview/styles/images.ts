import { radii } from "../../../../design/tokens/radii";
import { pointerType as typeScale, touchType } from "../../../../design/tokens/typeScale";
/**
 * Images in a note: the row, the selected image, its handles and its bar.
 *
 * One consecutive slice of `livePreviewStyles`, moved out of `livePreview.ts`
 * verbatim and in its original order; `../../livePreview.ts` joins the slices
 * back into the identical string. Order matters to the cascade, so a rule is
 * never moved between slices.
 */
export const imageStyles = `
/*
  IMAGES IN A NOTE — the row, the selected image, and its bar.

  Two things here are not cosmetic. The controls appear on the SELECTED image
  only, because a picture wearing permanent furniture reads as a form control
  rather than as a picture; and they are real buttons, so focus-visible keeps
  them reachable without a pointer. The image is painted on the code wash rather
  than on nothing, so a PNG with transparency has a ground in dark mode — an
  image keeps its own background here, the same argument previewDocument makes.
*/
.cm-lp-images {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
  padding: 10px 0;
  position: relative;
}
/*
  Under the words of its own line: a full-width inline box always wraps onto a
  row of its own, and the hanging indent of a list item stops at the picture.
  Closer to its own words above than to the next line's below.
*/
.cm-lp-images-inline {
  display: inline-flex;
  width: 100%;
  box-sizing: border-box;
  padding: 4px 0 12px;
  text-indent: 0;
  vertical-align: top;
}
.cm-lp-image {
  position: relative;
  margin: 0;
  max-width: 100%;
  min-width: 96px;
  flex: 0 1 auto;
}
/*
  THE CURSORS ARE THE INSTRUCTIONS.

  Over a writable image the pointer says "you can pick this up" — grab, and
  grabbing while it is moving. Over the side handles it says "you can pull this
  wider". Nothing about the picture says "type here", because you cannot.
*/
.cm-lp-image-live { cursor: grab; }
.cm-lp-image-moving { cursor: grabbing; opacity: 0.5; }
.cm-lp-image-img {
  display: block;
  width: 100%;
  height: auto;
  border-radius: ${radii.sm}px;
  background: var(--lp-code-bg);
}
/* A hairline on hover: enough to say the picture is a thing, not a decoration. */
.cm-lp-image-live:hover .cm-lp-image-img {
  outline: 1px solid var(--lp-line-strong);
  outline-offset: 3px;
}
.cm-lp-image-on .cm-lp-image-img,
.cm-lp-image-live.cm-lp-image-on:hover .cm-lp-image-img {
  outline: 2px solid var(--lp-link);
  outline-offset: 3px;
}
/*
  The handles. The two side bars are on every writable image and appear under
  the pointer, because resizing is the commonest thing anybody does to a picture
  and it should not need a click first; the corners belong to the selected one.
*/
.cm-lp-image-handle {
  position: absolute;
  padding: 0;
  border: 0;
  background: var(--lp-link);
  opacity: 0;
  touch-action: none;
}
.cm-lp-image-handle-w,
.cm-lp-image-handle-e {
  top: calc(50% - 17px);
  width: 6px;
  height: 34px;
  border-radius: 3px;
  cursor: ew-resize;
}
.cm-lp-image-handle-w { left: -5px; }
.cm-lp-image-handle-e { right: -5px; }
.cm-lp-image-handle-nw,
.cm-lp-image-handle-ne,
.cm-lp-image-handle-sw,
.cm-lp-image-handle-se {
  width: 11px;
  height: 11px;
  border-radius: 3px;
}
.cm-lp-image-handle-nw { left: -8px; top: -8px; cursor: nwse-resize; }
.cm-lp-image-handle-ne { right: -8px; top: -8px; cursor: nesw-resize; }
.cm-lp-image-handle-sw { left: -8px; bottom: -8px; cursor: nesw-resize; }
.cm-lp-image-handle-se { right: -8px; bottom: -8px; cursor: nwse-resize; }
.cm-lp-image-live:hover .cm-lp-image-handle,
.cm-lp-image-on .cm-lp-image-handle,
.cm-lp-image-handle:focus-visible {
  opacity: 1;
}
/* A handle under a moving image would be a target chasing the pointer. */
.cm-lp-image-moving .cm-lp-image-handle { opacity: 0; }
.cm-lp-image-badge {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 3px 7px;
  border-radius: 5px;
  font-family: var(--lp-mono);
  font-size: ${typeScale.label}px;
  color: var(--lp-content);
  background: var(--lp-menu);
}
/*
  The bar floats over the top of the image it belongs to (barPlace.ts), which is
  where the hand already is. It is absolutely positioned so it cannot change the
  row's height and make the note jump as an image is selected and deselected.

  Everything that floats here is on the menus' paper. --lp-code-bg is ink at 5%,
  so whatever was under the bar was read through it.
*/
.cm-lp-image-bar {
  position: absolute;
  left: 8px;
  top: 8px;
  z-index: 3;
  box-sizing: border-box;
  width: max-content;
  max-width: var(--image-row-width, none);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  padding: 5px 6px;
  border-radius: ${radii.card}px;
  background: var(--lp-menu);
  box-shadow: var(--lp-bubble-shadow);
  font-family: var(--lp-ui);
  white-space: nowrap;
  cursor: default;
}
.cm-lp-image-chip,
.cm-lp-image-tool {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: ${radii.sm}px;
  background: transparent;
  color: var(--lp-muted);
  font-family: inherit;
  font-size: ${typeScale.meta}px;
  cursor: pointer;
}
.cm-lp-image-chip-on,
.cm-lp-image-tool-on {
  background: var(--lp-link);
  color: var(--lp-bg);
  font-weight: 600;
}
.cm-lp-image-tool-text {
  color: var(--lp-content);
}
.cm-lp-image-remove {
  color: var(--lp-heading);
}
.cm-lp-image-divider {
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--lp-line-strong);
}
/* Alt text, in a field that opens under the bar and closes when it is done. */
.cm-lp-image-alt {
  position: absolute;
  --image-alt-width: min(420px, var(--image-row-width, 100%));
  left: min(0px, calc(var(--image-row-left, 0px) + var(--image-row-width, 100%) - var(--image-alt-width)));
  top: calc(100% + 10px + var(--image-bar-under, 0px));
  z-index: 2;
  box-sizing: border-box;
  width: var(--image-alt-width);
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: ${radii.card}px;
  background: var(--lp-menu);
  font-family: var(--lp-ui);
  box-shadow: var(--lp-menu-shadow);
}
.cm-lp-image-alt-label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: ${typeScale.label}px;
  color: var(--lp-muted);
}
.cm-lp-image-alt-field {
  font-family: inherit;
  font-size: ${typeScale.ui}px;
  color: var(--lp-content);
  background: transparent;
  border: 1px solid var(--lp-line-strong);
  border-radius: ${radii.sm}px;
  padding: 8px 10px;
}
.cm-lp-image-alt-hint {
  font-size: ${typeScale.meta}px;
  line-height: 1.45;
  color: var(--lp-muted);
}
/* Under a finger the keys are taller, and the words take a line of their own. */
@media (pointer: coarse) {
  .cm-lp-image-bar { max-width: min(312px, var(--image-row-width, 100vw)); }
  .cm-lp-image-chip,
  .cm-lp-image-tool { min-width: 36px; height: 36px; }
  /* Under 16 an iPhone zooms the whole page into the field. */
  .cm-lp-image-alt-field { font-size: ${touchType.ui}px; }
  .cm-lp-image-divider-turn { flex-basis: 100%; width: 100%; height: 0; margin: 0; }
}
/*
  Where the line will land. Drawn in the scroller rather than in the row,
  because the drop can be anywhere in the note and a caret parented to the image
  would be clipped by it.
*/
.cm-lp-image-caret {
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--lp-link);
  pointer-events: none;
}
/*
  An image with no picture (\`drawMissing\`): an image-sized card where it would
  be, so the note keeps its shape. The <img> that never got bytes is not drawn,
  so no broken-image glyph or alt text shows through.
*/
.cm-lp-image-unloaded > .cm-lp-image-img {
  display: none;
}
.cm-lp-image-gone {
  box-sizing: border-box;
  width: 240px;
  max-width: 100%;
  min-height: 148px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 16px 14px;
  border-radius: ${radii.sm}px;
  border: 1px solid var(--lp-line);
  background: var(--lp-raised);
  color: var(--lp-muted);
  text-align: center;
}
.cm-lp-image-gone-icon {
  width: 20px;
  height: 20px;
  margin-bottom: 4px;
  color: var(--lp-muted);
}
.cm-lp-image-gone-title {
  font-family: inherit;
  font-size: ${typeScale.ui}px;
  line-height: 1.45;
  font-weight: 600;
  color: var(--lp-content);
}
.cm-lp-image-gone-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--lp-mono);
  font-size: ${typeScale.label}px;
  line-height: 1.55;
  color: var(--lp-muted);
}
.cm-lp-image-gone-action {
  margin-top: 8px;
  padding: 4px 10px;
  border-radius: ${radii.sm}px;
  border: 1px solid var(--lp-line-strong);
  background: transparent;
  font: inherit;
  font-size: ${typeScale.meta}px;
  line-height: 1.45;
  font-weight: 600;
  color: var(--lp-content);
  cursor: pointer;
}
.cm-lp-image-gone-action:hover {
  background: var(--lp-line);
}
.cm-lp-image-gone-action:disabled {
  opacity: 0.6;
  cursor: default;
}
.cm-lp-image-gone-action:focus-visible {
  outline: 2px solid var(--lp-link);
  outline-offset: 2px;
}
`;
