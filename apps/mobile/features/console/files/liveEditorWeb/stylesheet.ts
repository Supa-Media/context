import { livePreviewStyles } from "../livePreview";
import { commentStyles } from "../comments/styles";
import { mockPinStyles } from "../mockFrame/styles";
import { setMockTheme, themeOfGround } from "../mockFrame/host";
import { popoverStyles } from "../comments/popoverStyles";
import { texInNoteStyles } from "../comments/tex/pending";
import { mailStyles } from "../mail/styles";
import { transcriptStyles } from "../transcript/styles";
import { darkShadows, fonts, layout, lightShadows, touchType } from "../../../design/tokens";
import type { Colors } from "../../../design/theme";
import { pointerType as typeScale } from "../../../design/tokens/typeScale";

/**
 * The stylesheet, injected once per document rather than per editor.
 *
 * `EditorView.theme` would scope this properly, but the decoration classes are
 * plain strings shared with the pure module and a theme would mean expressing
 * them twice. One `<style>` with a stable id is the smaller lie.
 */
const STYLE_ELEMENT_ID = "context-live-preview-styles";

/**
 * Write the stylesheet, creating the element the first time and rewriting it
 * whenever the palette changes.
 *
 * It used to return early once the element existed, which was right while the
 * app had one palette and is a stale-colour bug now: the first editor to mount
 * would decide the note's colours for the rest of the session, and a change of
 * appearance would leave the surrounding app light and the note dark.
 *
 * One element for the document rather than one per editor, because these are
 * CSS custom properties on a shared class and CodeMirror's own
 * `EditorView.theme` would mean expressing the decoration classes twice. That
 * is only correct while the whole document is in one scheme, which is the case
 * here: the appearance comes from `useColors()`, and every editor on screen
 * reads the same one.
 */
export function ensureStyles(colors: Colors): void {
  if (typeof document === "undefined") return;
  // Live mocks are drawn in the app's theme (`mockFrame/host.ts`).
  setMockTheme(themeOfGround(colors.ground));
  const css = liveEditorCss(colors);
  if (adoptStyles(document, css)) return;
  let style = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  const fresh = style === null;
  if (style === null) {
    style = document.createElement("style");
    style.id = STYLE_ELEMENT_ID;
  }
  style.textContent = css;
  if (fresh) document.head.appendChild(style);
}

/**
 * The adopted sheet these rules live in, where the browser has them.
 *
 * A `<style>` whose text script writes is inline style to a Content Security
 * Policy, so it would need `'unsafe-inline'` (the CASA scan's "CSP:
 * style-src unsafe-inline"; `infra/router/src/cspReport.ts`). A constructed
 * sheet adopted by the document is CSSOM, which a policy does not govern, so
 * the same rules apply with no inline style at all.
 *
 * Browsers without constructable sheets (Safari before 16.4, and jsdom), or
 * one that claims the API and then refuses the sheet, keep the `<style>`
 * element. That fallback is still inline style: under an enforced style
 * policy without `'unsafe-inline'` those browsers would draw the editor
 * unstyled, so it is not strict-CSP compatible.
 */
let adopted: CSSStyleSheet | null = null;

type Adopting = Document & { adoptedStyleSheets?: CSSStyleSheet[] };

function adoptStyles(doc: Adopting, css: string): boolean {
  if (!Array.isArray(doc.adoptedStyleSheets) || typeof CSSStyleSheet === "undefined") return false;
  try {
    const sheet = adopted ?? new CSSStyleSheet();
    sheet.replaceSync(css);
    if (!doc.adoptedStyleSheets.includes(sheet)) doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    // A setter that ignored the sheet has adopted nothing.
    if (!doc.adoptedStyleSheets.includes(sheet)) return false;
    adopted = sheet;
    return true;
  } catch {
    return false;
  }
}

/** The rules, for whichever of the two ways `ensureStyles` applies them. */
export function liveEditorCss(colors: Colors): string {
  const dark = themeOfGround(colors.ground) === "dark";
  return `
.cm-lp-root {
  --lp-heading: ${colors.text};
  --lp-muted: ${colors.text2};
  --lp-link: ${colors.noteLink};
  --lp-check: ${colors.switchOn};
  --lp-check-ink: ${colors.switchKnob};
  --lp-missing: ${dark ? 0.75 : 0.55};
  --lp-code-bg: ${colors.chipFill};
  --lp-mark: ${colors.markWash};
  --lp-tag: ${colors.text};
  --lp-tag-wash: ${colors.tapeWash};
  --lp-mono: ${fonts.mono};
  /*
    THIS BLOCK IS THE CONTRACT, AND IT HAS BEEN BROKEN TWICE THE SAME WAY.

    Everything drawn inside the editor — the shared stylesheet appended below,
    the completion list's theme, the link affordance — names its colours as
    --lp-* custom properties rather than as values, because the same rules run
    inside the iOS WebView where the palette arrives over a bridge. The guest
    declares the whole set (webview/host.ts themeVars, webview/styles.ts); this
    half has to declare the same set or those rules are talking to nothing.

    A missing one does not fail loudly. An unknown custom property makes its
    whole declaration invalid at computed-value time, so a colour naming one
    becomes inherit rather than an error — and the text takes whatever colour
    the app around the editor happens to be using, which was white ink on the
    light ground in the completion list and in every form label. It was right
    on iOS the whole time, which is exactly why nobody found it by looking at a
    phone.

    So: KEEP THIS IN STEP WITH themeVars. liveEditorMount.test.ts asserts
    that every --lp-* any mounted stylesheet reads is one declared here, which
    is the guard rather than this paragraph.
  */
  --lp-content: ${colors.text};
  /*
    Hairlines, which this file had no token for at all — a rule that needed one
    borrowed --lp-code-bg, and that is the code fence's *fill*: #F5F5F5 on a
    #FFFFFF ground, which is not an edge. The palette has had the right two
    values the whole time.
  */
  --lp-line: ${colors.line};
  --lp-line-strong: ${colors.lineStrong};
  --lp-raised: ${colors.surface2};
  /* The list behind [[ and /, on the paper and shadow every menu has. */
  --lp-menu: ${colors.menuSurface};
  --lp-accent: ${colors.accent};
  --lp-menu-shadow: ${(dark ? darkShadows : lightShadows).popup};
  /* The small bar over what is picked: a selected picture's (livePreview/styles/images.ts). */
  --lp-bubble-shadow: ${(dark ? darkShadows : lightShadows).bubble};
  /* An embedded CSV and the long-table tip (csvEmbed/styles.ts), per the doc-collaboration ui-spec. */
  --lp-soft: ${colors.muted};
  --lp-accent-text: ${colors.accentText};
  --lp-chrome-muted: ${colors.chromeMuted};
  --lp-hint-wash: ${colors.hintWash};
  --lp-hint-border: ${colors.hintBorder};
  --lp-hint-text: ${colors.hintText};
  /* A live mock's Live and Still marks (mockFrame/widget.ts), as the native half names them. */
  --lp-ok: ${colors.okText};
  --lp-warn: ${colors.warn};
  /* The wash behind a focused control, so focus is a ring rather than one
     pixel of border changing colour. */
  --lp-focus-ring: ${colors.accentDim};
  /*
    What a menu item that removes something is drawn in. The rust family
    tokens.ts reserves for conflict, revoked and failed; Delete row is the
    first thing in the editor that destroys anything on a press. (No backticks
    in this comment: it is inside a template literal and one would end it.)
  */
  --lp-danger: ${colors.crit};
  /*
    What the note is drawn *on*. The editor itself is transparent (below), so
    this names the surface behind it rather than painting one. The checkbox's
    tick is cut out of the filled box in this colour.
  */
  --lp-bg: ${colors.noteSheet};
  /*
    The face the rendered blocks are set in — a form's fields, a table's cells.
    Not the scroller's own font-family, which is set directly below: that one
    is the note's body text and existed before anything here needed a token.
  */
  --lp-body: ${fonts.reading};
  /* The interface face, for the small lines the page draws itself: a table's header, a callout's head. */
  --lp-ui: ${fonts.body};
  /*
    THE READING MEASURE — the one --lp-* here that is not a colour or a face.

    It is in this block rather than beside the rule that uses it for the
    reason the paragraph above gives: the identical rule runs inside the iOS
    WebView, where every --lp-* arrives over the bridge, so a property
    declared on one host and read on both is a declaration that silently
    becomes nothing on the other. themeVars sends this one too.

    A BARE NUMBER, and the unit is added by the rule that uses it. A
    font-relative length inside a custom property may be resolved either where
    the property is declared or where it is substituted, and engines differ —
    and those are two different lengths here, because this element is Times New
    Roman at 16px (nothing sets a face on it) while the note is a sans at
    14.5px. Multiplying by 1em down in .cm-content resolves it against the text
    it is measuring, on every engine.

    The number is layout.readingMeasureEm, which carries the argument for it,
    including why it is em rather than the ch that nominally means characters.
  */
  --lp-measure: ${layout.readingMeasureEm};
  height: 100%;
}
.cm-lp-root .cm-editor { height: 100%; background: transparent; }
/* A short note on a phone is shorter than the list that opens in it, which was cut at the note's foot. */
.cm-lp-root:has(.cm-tooltip-autocomplete) { overflow: visible !important; }
.cm-lp-root .cm-editor.cm-focused { outline: none; }
.cm-lp-root .cm-scroller {
  /* The note's text is read in Libron; the interface around it is not. */
  font-family: ${fonts.reading};
  /*
    The two numbers noteGutterFor needs, spent here and read there.

    (No backticks in this comment: it is inside a template literal, and one
    would end the string — the same trap frontmatterRange's neighbour records.)

    They were literals, which is fine for a rule nothing else has to line up
    with — and the breadcrumb above the note does. layout.noteFontSize is what
    --lp-measure is multiplied by down in .cm-content, and layout.notePadX is
    the gutter the measure is centred inside; anything drawn over this column
    adds them the same way or sits four points off the text at one width and
    level at another.
  */
  font-size: ${layout.noteFontSize}px;
  line-height: 24px;
  padding: 24px ${layout.notePadX}px 160px;
  overflow: auto;
}
/*
  Through the property rather than the value, so the body text and everything
  that says "the note's ink" resolve to one colour. The media query below moves
  both by moving the property once.
*/
.cm-lp-root .cm-content {
  color: var(--lp-content);
  caret-color: ${colors.text};
  /*
    ONE COLUMN, AND EVERYTHING IN THE NOTE SHARES IT.

    The measure is on .cm-content rather than on .cm-line because a note is
    not only prose: a table, a form, a rendered diagram and a code fence are
    block children of the same element, and constraining the lines alone would
    leave every one of those starting at a different left edge from the
    sentence above it. Nothing is allowed to be wider than the text it belongs
    to; what a wide table gets instead is its own scroller (.cm-lp-grid's
    overflow-x), which is why a 12-column table still reads as part of the
    document rather than dragging the document sideways.

    PADDING RATHER THAN MAX-WIDTH, BECAUSE THE EMPTY HALF OF THE PANE IS
    STILL THE EDITOR.

    The obvious recipe is max-width plus auto margins, and it draws exactly
    the same column. It was measured in Chromium and rejected: it makes
    .cm-content 572px wide inside a 1192px pane, so the 310px either side of
    the text stop being the editable surface. A click there lands on
    .cm-scroller, the editor does not take focus, and nothing happens — on a
    desktop console that is half the note's apparent area gone dead, and
    clicking beside a line to put the caret in it is something people do.

    Padding keeps .cm-content the full width of the pane, so CodeMirror's own
    mousedown handler still maps a click in the margin to the nearest position
    the way it always did, while every block child is inset to the measure.
    The max() floor is what hands the width back at narrow widths: once the
    pane is no wider than the measure the padding is zero and .cm-scroller's
    --lp-pad-x is the only gutter, which is the phone.

    1em is this element's own font size — the note's — which is the point of
    doing the multiplication here rather than storing a length.
  */
  padding-inline: max(0px, calc((100% - var(--lp-measure) * 1em) / 2));
}
.cm-lp-root .cm-line { padding: 0; }
/* On a phone a done task is ink, as everything else drawn on a note there is. */
@media (max-width: ${layout.narrowBreakpoint - 0.02}px) and (pointer: coarse) { .cm-lp-root.cm-lp-root { --lp-check: ${colors.text}; --lp-check-ink: ${colors.ground}; } }

/*
  The phone reads the note; it does not inspect it. Same buffer, same
  decorations, larger measure and more air — see the native half's file comment
  for the argument. A media query rather than a prop because this stylesheet is
  injected once for the document and has no React state to read; the breakpoint
  is layout.narrowBreakpoint, which is what densityFor calls compact, so the
  two surfaces change over at the same width instead of at two numbers that
  agree until somebody edits one. Minus 0.02 rather than minus 1: densityFor
  says compact below the breakpoint, and CSS max-width is inclusive, so a whole
  point would leave a window between 879 and 880 where one surface had changed
  over and the other had not. (No backticks in here: this comment is inside a
  template literal, and one would end the string.)
*/
@media (max-width: ${layout.narrowBreakpoint - 0.02}px) and (pointer: coarse) {
  .cm-lp-root .cm-scroller {
    /* 17 on 26, with 20 either side: a phone is held further away (Quiet, 2026-12-22). */
    font-size: ${touchType.body}px;
    line-height: 26px;
    padding: 12px ${layout.noteMargin}px 96px;
  }
  .cm-lp-root .cm-lp-h2 { font-size: ${touchType.h2}px; }
  /* The phone's title: 28, against 32 on a pointer (livePreview.ts). */
  .cm-lp-root .cm-lp-h1 { font-size: ${touchType.noteTitle}px; }
}
/*
  The line under a note's title (titleLine.ts): the Text "error" variant's
  size, in the tone's text colour. Values rather than --lp-* properties
  because only this half draws it — the guest has no title line, so a
  property here would be one the contract above says it must also declare.
*/
.cm-lp-root .cm-lp-title-note {
  font-family: ${fonts.body};
  font-size: ${typeScale.ui}px;
  line-height: 20px;
  padding: 2px 0 6px;
}
.cm-lp-root .cm-lp-title-note-problem { color: ${colors.critText}; }
.cm-lp-root .cm-lp-title-note-held { color: ${colors.warnText}; }
/*
  The box under the title the property chips are drawn in (propertySlot.ts):
  room above for the title's descent, more below so the chips read as the
  name's and not the first paragraph's. The chips draw themselves.
*/
.cm-lp-root .cm-lp-property-slot { padding: 8px 0 16px; cursor: default; }
/*
  With no title line in the text, the name is drawn over the editor, which keeps its own room above its first line
  (24 on a pointer, 12 on a phone), and no blank line follows. The line is drawn up into that room, and the box keeps
  more below, so the distances are the ones under a written title. Moved, not given a margin: CodeMirror measures a
  block widget without its margins.
*/
.cm-lp-root .cm-lp-property-slot-untitled { padding: 0 0 20px; }
.cm-lp-root .cm-lp-property-slot-untitled > * { position: relative; top: -12px; }
@media (max-width: ${layout.narrowBreakpoint - 0.02}px) and (pointer: coarse) {
  .cm-lp-root .cm-lp-property-slot-untitled { padding: 0 0 32px; }
  .cm-lp-root .cm-lp-property-slot-untitled > * { top: 0; }
}
/*
  Nothing drawn in the box, so no room for it: a note just made on a phone (PropertyChips.tsx, keepsRoom). What stays
  is the 16 between a title and its text, where the text brings none of its own (propertySlot.ts, spacedBelow).
*/
.cm-lp-root .cm-lp-property-slot:has(> :empty) { padding: 0 0 16px; }
.cm-lp-root .cm-lp-property-slot-spaced:has(> :empty),
.cm-lp-root .cm-lp-property-slot-untitled:has(> :empty) { padding: 0; }
${livePreviewStyles}
${commentStyles(colors, fonts.body)}
${mockPinStyles(colors, fonts.body)}
${popoverStyles(colors, fonts.body)}
${texInNoteStyles({ text: colors.text, ground: colors.ground, ins: `color-mix(in srgb, ${colors.ok} 18%, ${colors.ground})`, del: `color-mix(in srgb, ${colors.crit} 15%, ${colors.ground})`, crit: colors.crit })}
${mailStyles(colors, fonts.body)}
${transcriptStyles(colors, fonts.body)}
`;
}
