import { EditorView } from "@codemirror/view";

/**
 * The link's own look, and the tooltip's.
 *
 * Colours come from the editor's CSS custom properties rather than from the
 * design tokens directly: the guest bundle runs inside a WebView that is handed
 * a palette at mount (`webview/styles.ts`), and a token imported here would be
 * the *build's* palette rather than the viewer's — dark links on a light phone.
 */
export const linkTheme = EditorView.theme({
  /*
    `--lp-link` and friends are the same variables `livePreview.ts` draws
    everything else from, and they are set per mount: `themeVars` in `host.ts`
    for the WebView, and the web editor's own wrapper for the browser. A colour
    imported from the design tokens here would be the *build's* palette rather
    than the viewer's — dark links on a light phone.
  */
  // Link blue words, underlined only under the pointer or keyboard focus (guide call 10c).
  ".cm-note-link": {
    color: "var(--lp-link)",
    textDecoration: "none",
    textUnderlineOffset: "3px",
    cursor: "pointer",
    /*
      Safari's own long-press callout is deliberately **not** suppressed any
      more. It was off here because long press used to be this feature's
      gesture and the system menu was the other thing answering to it; now a
      tap follows the link and a long press is a selection, so a link is the
      one piece of text in the note with no reason left to behave differently
      from the rest of it.
    */
  },
  /*
    A bare name nothing answers to (`unresolvedNoteLinksIn`): the link colour,
    faded, with no underline. The nested selector is for live preview's span.
  */
  ".cm-note-link:hover, .cm-note-link:focus-visible": { textDecoration: "underline", textDecorationThickness: "1px" },
  ".cm-note-link-unresolved, .cm-note-link-unresolved .cm-lp-link": {
    color: "var(--lp-link)",
    textDecorationLine: "none",
    cursor: "text",
  },
  // A link this page can't open (`NoteLinkContext.closed`): the words it sits in, and nothing that asks for a press.
  ".cm-note-link-closed .cm-lp-link, .cm-note-link-closed .cm-lp-link:hover": {
    color: "inherit",
    fontWeight: "inherit",
    textDecoration: "none",
  },
  "&.cm-notes-closed .cm-lp-tag": { cursor: "inherit" },
  ".cm-note-link-makes, .cm-note-link-makes .cm-lp-link": { cursor: "pointer" },
  // On the outer span alone: opacity multiplies, and faded twice the words fell under what can be read.
  ".cm-note-link-unresolved": { opacity: "var(--lp-missing)" },
  ".cm-note-link:hover, .cm-note-link:focus-visible, .cm-note-link-unresolved:hover, .cm-note-link-unresolved:focus-visible": {
    textDecorationLine: "underline",
    textUnderlineOffset: "2px",
  },
  ".cm-note-link-tooltip": {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    padding: "6px 9px",
    borderRadius: "8px",
    border: "1px solid var(--lp-code-bg)",
    background: "var(--lp-bg)",
    color: "var(--lp-content)",
    font: "12px/1.4 system-ui, sans-serif",
    maxWidth: "320px",
    boxShadow: "0 6px 20px rgba(0,0,0,0.18)",
  },
  ".cm-note-link-name": { fontWeight: "500", wordBreak: "break-all" },
  ".cm-note-link-hint": { color: "var(--lp-muted)" },
});
