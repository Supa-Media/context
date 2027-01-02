/**
 * How the note is drawn inside the web view.
 *
 * Every value is a `var(--lp-…)` the host sets — see `themeVars` in `host.ts`.
 * This file states *relationships* and the host states values, which is the
 * split `livePreview.ts` already uses for its own type scale, and it is what
 * lets the same stylesheet draw two palettes and two densities without holding
 * either. Nothing here holds a colour, for the same reason no module in the app
 * holds a palette: a surface that decides its own colours is a third palette,
 * and the one nobody remembers to update.
 *
 * **In particular there is no media query.** The web half switches to reading
 * type below `layout.narrowBreakpoint`; here that switch is `densityFor` on the
 * native side, sent over as values. Same numbers, same crossover, one source —
 * rather than a breakpoint written down twice, in two units, in two files.
 *
 * The type scale itself is `livePreviewStyles`, imported rather than restated,
 * because the console and the phone are showing the same note and "a note that
 * reflows differently on the two platforms is two documents".
 *
 * This module lives inside the guest bundle and is compiled by esbuild. It is
 * never imported by the native host: it pulls in `livePreview.ts`, which pulls
 * in CodeMirror, which must not enter the React Native bundle.
 */

import { livePreviewStyles } from "../livePreview";
import { commentStyles, type CommentPalette } from "../comments/styles";
import { mailStyles } from "../mail/styles";
import { transcriptStyles } from "../transcript/styles";

/**
 * The stylesheet, as one string.
 *
 * A function rather than a constant so the tests read it the way the guest
 * does, and so nothing is computed at module scope.
 */
export function guestStyles(): string {
  return `
:root {
  /*
    Defaults, so a bundle whose first theme message never arrives is a readable
    note rather than black text on a black ground. The host overwrites all of
    these on mount; these are the values only a broken bridge sees, and they are
    deliberately neutral rather than either palette — which the focus ring and
    the selection were not: both were blue-600 at two alphas, left over from the
    palette that was retired, in the two variables that paint what somebody has
    selected in their own note. They are greys now, which is what "neutral"
    said. The live values are the palette's and come over the bridge; see
    LiveEditor.web.tsx and host.ts. (No backticks in any comment below: this
    whole stylesheet is inside a template literal and one would end the
    string.)
  */
  --lp-bg: #FBF8F1;
  --lp-content: #222222;
  --lp-heading: #111111;
  --lp-muted: #666666;
  --lp-link: #3B5BDB;
  --lp-check: var(--lp-link);
  --lp-check-ink: var(--lp-bg);
  --lp-missing: 0.55;
  --lp-code-bg: rgba(0,0,0,0.06);
  --lp-mark: rgba(255,229,0,0.42);
  --lp-tag: #222222;
  --lp-tag-wash: rgba(122,114,100,0.13);
  --lp-line: rgba(0,0,0,0.09);
  --lp-line-strong: rgba(0,0,0,0.18);
  --lp-raised: rgba(0,0,0,0.03);
  --lp-focus-ring: rgba(0,0,0,0.08);
  --lp-danger: #B23A2B;
  --lp-caret: #222222;
  --lp-selection: rgba(0,0,0,0.14);
  --lp-mono: ui-monospace, Menlo, monospace;
  --lp-body: -apple-system, system-ui, sans-serif;
  --lp-ui: -apple-system, system-ui, sans-serif;
  /* Comments: the highlight, its underline, a person's and an agent's marks. */
  --lp-comment-wash: rgba(223,172,82,0.20);
  --lp-comment-wash-active: rgba(223,172,82,0.40);
  --lp-warn: #B7791F;
  --lp-ok: #2F7A4B;
  --lp-accent: #444444;
  --lp-agent: #555555;
  /* The comment sheet's one solid button, as the shared Button's primary. */
  --lp-primary-fill: var(--lp-accent);
  --lp-primary-label: var(--lp-bg);
  --lp-primary-off-fill: var(--lp-soft);
  --lp-primary-off-label: var(--lp-bg);
  /* An embedded CSV and the long-table tip. */
  --lp-soft: #666666;
  --lp-accent-text: #444444;
  --lp-chrome-muted: #888888;
  --lp-hint-wash: rgba(0,0,0,0.03);
  --lp-hint-border: rgba(0,0,0,0.12);
  --lp-hint-text: #444444;
  /* What floats over the note: a selected picture's bar and its alt field. */
  --lp-menu: var(--lp-bg);
  --lp-menu-shadow: 0 0 0 1px var(--lp-line-strong), 0 8px 24px var(--lp-line-strong);
  --lp-bubble-shadow: 0 0 0 1px var(--lp-line-strong), 0 4px 10px var(--lp-line-strong);

  /* The type scale. See themeVars for the two sets of values. */
  --lp-size: 16px;
  --lp-title: 32px;
  --lp-h2: 23px;
  --lp-leading: 24px;
  --lp-pad-top: 12px;
  --lp-pad-x: 20px;
  --lp-pad-bottom: 96px;

  /*
    The reading measure — how long a line of prose may get, as a multiple of
    the note's own font size, so it is the same sentence at both densities.
    A bare number: the rule that uses it multiplies by 1em there, where the
    note's type is, rather than here where this element's is. The value is
    layout.readingMeasureEm, which carries the argument for the number and
    reaches the real document through themeVars; this copy is the
    broken-bridge fallback, like the colours above.
  */
  --lp-measure: 40;

  /* How much of the editor something else is covering. See the inset message. */
  --lp-inset-bottom: 0px;
}

html, body {
  height: 100%;
  margin: 0;
  padding: 0;
  background: var(--lp-bg);
  /*
    The document does not scroll; the editor's own scroller does. Without this
    WKWebView gives the page a scroll view of its own and the note ends up with
    two, which on a phone reads as the text sticking and then lurching. The
    host sets scrollEnabled={false} for the same reason, on the other side.
  */
  overflow: hidden;
  overscroll-behavior: none;
  -webkit-text-size-adjust: 100%;
  -webkit-tap-highlight-color: transparent;
}

/*
  Everything below is prefixed with the host element's id, and that is not
  ornament.

  CodeMirror injects its own base theme through style-mod at the moment the
  view is constructed — which is AFTER this stylesheet has been appended to the
  head — and that base theme sets font-family: monospace on .cm-scroller and
  padding on .cm-line. At equal specificity the later sheet wins, so the whole
  note rendered in a code face with the wrong line box, which is exactly what
  the first screenshot of this editor showed. An id beats a class and does not
  depend on which sheet was appended first. The web half never hit this because
  its selectors are already two classes deep (.cm-lp-root .cm-scroller).
*/
#root { height: 100%; }

#root .cm-editor { height: 100%; background: transparent; }
#root .cm-editor.cm-focused { outline: none; }
#root .cm-lp-h1 { font-size: var(--lp-title); }
#root .cm-lp-h2 { font-size: var(--lp-h2); }

#root .cm-scroller {
  font-family: var(--lp-body);
  /*
    On a phone this resolves to 16px, which is also the number below which iOS
    zooms the page when a field takes focus. So it is load-bearing twice: the
    measured reading size, and what stops the note jumping to 150% the moment
    somebody taps into it.
  */
  font-size: var(--lp-size);
  line-height: var(--lp-leading);
  /*
    The bottom padding grows by whatever the keyboard is covering, so the last
    line of a note can always be scrolled clear of it. It is on the scroller
    rather than on the host's layout because moving the web view would reflow
    the whole document every time the keyboard opened.
  */
  padding: var(--lp-pad-top) var(--lp-pad-x)
           calc(var(--lp-pad-bottom) + var(--lp-inset-bottom));
  overflow: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
}

#root .cm-content {
  color: var(--lp-content);
  caret-color: var(--lp-caret);
  /*
    The reading measure, inset with padding so the column is measured while
    the element stays the full width of the pane — see the web half's copy of
    this rule for both halves of that: why a table and a form have to share
    the paragraph's left edge, and why a click in the margin still has to
    reach the editor.

    On a phone it never binds: 40em at 16px is 640pt of text and the widest
    phone this runs on has under 400 inside its gutters, so the max() floor is
    zero, --lp-pad-x is the only gutter, and this is the rule that does
    nothing until somebody turns an iPad sideways.

    1em is this element's own font size — var(--lp-size), the note's — which
    is why the number arrives unitless and is multiplied here.
  */
  padding-inline: max(0px, calc((100% - var(--lp-measure) * 1em) / 2));
}
#root .cm-line { padding: 0; }
#root .cm-cursor, #root .cm-dropCursor { border-left-color: var(--lp-caret); }
#root .cm-selectionBackground,
#root .cm-content ::selection { background: var(--lp-selection); }
#root .cm-placeholder { color: var(--lp-muted); }

/*
  A note the viewer may not write reads; it does not pretend to be a text
  field. The facets in editorSetup.ts are what actually refuse the edit — this
  is only so the caret does not blink on a surface nothing can be typed into.
*/
#root .cm-editor[aria-readonly="true"] .cm-cursor { display: none; }

${livePreviewStyles}
${commentStyles(GUEST_COMMENT_PALETTE, "var(--lp-body)").replaceAll(".cm-lp-root", "#root")}
${mailStyles(GUEST_COMMENT_PALETTE, "var(--lp-body)").replaceAll(".cm-lp-root", "#root")}
${transcriptStyles(GUEST_COMMENT_PALETTE, "var(--lp-body)").replaceAll(".cm-lp-root", "#root")}
`;
}

/*
  The comment colours, as the custom properties themeVars sends: the palette
  arrives over the bridge after this stylesheet is written, so the guest names
  where each colour will be rather than what it is. The web half's selectors
  are scoped to .cm-lp-root, the element it mounts in; here that element is
  #root, which also out-ranks CodeMirror's own theme, as the header above says.
*/
const GUEST_COMMENT_PALETTE: CommentPalette = {
  commentWash: "var(--lp-comment-wash)",
  commentWashActive: "var(--lp-comment-wash-active)",
  warn: "var(--lp-warn)",
  text: "var(--lp-heading)",
  text2: "var(--lp-muted)",
  muted: "var(--lp-muted)",
  surface: "var(--lp-bg)",
  line: "var(--lp-line)",
  lineStrong: "var(--lp-line-strong)",
  accent: "var(--lp-accent)",
  accentDim: "var(--lp-focus-ring)",
  chipFill: "var(--lp-code-bg)",
  markTeam: "var(--lp-agent)",
  critText: "var(--lp-danger)",
  okText: "var(--lp-ok)",
  primaryFill: "var(--lp-primary-fill)",
  primaryLabel: "var(--lp-primary-label)",
  primaryDisabledFill: "var(--lp-primary-off-fill)",
  primaryDisabledLabel: "var(--lp-primary-off-label)",
};
