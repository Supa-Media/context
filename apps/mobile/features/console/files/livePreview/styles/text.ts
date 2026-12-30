import { radii } from "../../../../design/tokens/radii";
import { pointerType as typeScale } from "../../../../design/tokens/typeScale";
/**
 * Frontmatter, inline marks, code and its highlighting, html
 * previews, quotes and callouts, links, bullets and checkboxes.
 *
 * One consecutive slice of `livePreviewStyles`, moved out of `livePreview.ts`
 * verbatim and in its original order; `../../livePreview.ts` joins the slices
 * back into the identical string. Order matters to the cascade, so a rule is
 * never moved between slices.
 */
export const textStyles = `
/*
  A note's metadata, drawn as metadata. Not hidden: the buffer is the Markdown,
  and a block the editor refuses to show is a block you cannot fix. See
  frontmatterRange above for what this replaced. (No backticks in this comment:
  it is inside a template literal and one would end the string.)
*/
.cm-lp-frontmatter {
  font-family: var(--lp-mono);
  font-size: 0.82em;
  line-height: 1.7;
  color: var(--lp-muted);
}
/*
  A cast block (the homepage's demo script), folded to one row while nobody
  is in it. Drawn like the frontmatter it folds like: small, muted, the mono
  face for the count. A press opens it; see castBlock.ts.
*/
.cm-lp-cast-block { padding: 0.25em 0; }
.cm-lp-cast {
  display: flex;
  align-items: baseline;
  gap: 0.45em;
  padding: 0.35em 0.6em;
  border-radius: ${radii.sm}px;
  background: var(--lp-code-bg);
  color: var(--lp-muted);
  font-size: 0.9em;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}
.cm-lp-cast-name { font-weight: 600; color: var(--lp-heading); }
.cm-lp-cast-count { font-family: var(--lp-mono); font-size: 0.92em; }
/*
  The join box (joinBlock.ts) keeps its children's margins inside it. The
  homepage's card has a bottom margin, and without a formatting context of its
  own that margin collapsed out of the box, where CodeMirror's measure of the
  widget never saw it. Every line below was then drawn lower than the editor
  believed, and a click on the page's last line resolved past the end of the
  note (every footer link opened the devlog, 2026-09-30).
*/
.cm-lp-join { display: flow-root; }
.cm-lp-join > .cm-lp-cast { margin: 0.25em 0; }
/*
  A dictated phrase the engine has not settled on yet.

  Grey and italic because that is what "heard, not written" has to look like:
  the reader has to be able to tell at a glance which words are in their file
  and which are the machine still thinking. It is a widget, so it is not in
  the document and cannot be selected, copied or saved — see dictate.ts.
*/
.cm-dictation-interim {
  color: var(--lp-muted);
  font-style: italic;
  white-space: pre-wrap;
}
.cm-lp-strong { font-weight: 600; color: var(--lp-heading); }
.cm-lp-em { font-style: italic; }
.cm-lp-strike { text-decoration: line-through; opacity: 0.7; }
/* <u>underlined</u> words: the tags hide, the words keep a plain underline. */
.cm-lp-underline {
  text-decoration: underline;
  text-underline-offset: 0.15em;
}
/*
  ==highlighted== words: a marker-pen fill and nothing else. No underline and
  no pointer, which is what a comment's wash carries, so the two never read as
  each other even when they overlap.
*/
.cm-lp-mark {
  background: var(--lp-mark);
  border-radius: 2px;
  padding: 0.05em 0;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
/*
  A #tag written in the text (tagGrammar.ts): a strip of paper tape, the
  same object a tag is on a board card and in the side panel, so a tag looks
  like one tag everywhere (owner, 2026-11-04). Its # stays, as it does on
  every chip.
*/
.cm-lp-tag {
  color: var(--lp-tag);
  background: var(--lp-tag-wash);
  border-radius: 1px;
  padding: 0.05em 0.45em 0.1em;
  font-size: ${typeScale.ui}px;
  font-weight: 500;
  cursor: pointer;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
/*
  The caret buffers CodeMirror puts beside a hidden mark are inline images, and a
  line may break at an image, so a comma after a link could start the next line.
  Out of flow they stay where they are for the caret but offer no break.
*/
:is(#root, .cm-lp-root) .cm-content img.cm-widgetBuffer { position: absolute; }
.cm-lp-code {
  font-family: var(--lp-mono);
  font-size: 0.875em;
  background: var(--lp-code-bg);
  border-radius: 4px;
  padding: 2px 4px;
}
/*
  A code block (fences.ts): one quiet fill with no edge. The two fence lines
  are its padding, 16 high whether or not the caret has brought their
  characters back, so clicking into code never moves the page. The language
  sits in the top right corner.
*/
.cm-lp-fence { font-family: var(--lp-mono); font-size: ${typeScale.ui}px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-fence-line { background: var(--lp-code-bg); padding-left: 16px; padding-right: 16px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-fence-head {
  border-top-left-radius: ${radii.sm}px;
  border-top-right-radius: ${radii.sm}px;
  text-align: right;
}
/* A height as well as a line-height: a line whose only characters are put away has no text to take one from. */
.cm-lp-fence-head, .cm-lp-fence-tail { line-height: 16px; min-height: 16px; }
/* A footnote: a small raised number in the sentence, and a small line that answers it. */
.cm-lp-footnote { color: var(--lp-link); font-size: 0.7em; line-height: 0; vertical-align: 0.45em; }
.cm-lp-footnote-line { font-size: 0.875em; color: var(--lp-soft); }
.cm-lp-fence-head .cm-lp-fence, .cm-lp-fence-tail .cm-lp-fence { font-size: ${typeScale.meta}px; color: var(--lp-soft); }
.cm-lp-fence-head .cm-lp-fence { position: relative; top: 5px; font-family: var(--lp-ui); }
.cm-lp-fence-tail, .cm-lp-fence-open { border-bottom-left-radius: ${radii.sm}px; border-bottom-right-radius: ${radii.sm}px; }
/* A rule: a hairline through the middle of its own line, until the caret is on it. */
.cm-lp-hr { line-height: 16px; }
.cm-lp-hr-drawn {
  background: linear-gradient(var(--lp-line-strong), var(--lp-line-strong)) center / 100% 1px no-repeat;
}
.cm-lp-hr-drawn .cm-lp-rule { color: transparent; }
/*
  R3 in the sweep: a fence in one of the three languages the bundle already
  carries (see FENCE_LANGUAGES) is coloured with tokens this file already has
  rather than a new one — see fenceHighlightStyle's own comment for why.
*/
.cm-lp-code-keyword { color: var(--lp-link); }
.cm-lp-code-string { color: var(--lp-heading); }
.cm-lp-code-comment { color: var(--lp-muted); font-style: italic; }
/*
  A rendered html-preview fence. See HtmlPreviewWidget for what is inside the
  frame and why nothing inside it can run.

  ## The height is fixed, and that is a gap rather than a choice

  Nothing here can measure the frame. Sizing an iframe to its content means
  script inside it reporting a height out, and script inside it is the one thing
  this feature never allows; the frame is also cross-origin by construction, so
  the host cannot reach in and read it either. So the box is a number, and it
  errs tall: a diagram drawn short leaves empty space under it, and a diagram
  drawn tall loses its bottom third. The second is the failure a reader notices.

  ## overflow: hidden is not tidying

  The markup in the fence may have been emailed in by a stranger, and a layout
  that escapes its box draws over real console UI — a toolbar, a save state, a
  privacy control. The clip is on the wrapper, so nothing the frame's own CSS
  does can widen it, and max-height keeps the box inside the viewport on a phone
  where 620px is most of the screen.

  pointer-events: none on the frame is what lets a click reach the editor and
  reveal the source. See the widget's comment.
*/
.cm-lp-preview-block { padding: 0.5em 0; }
.cm-lp-preview {
  overflow: hidden;
  border: 1px solid var(--lp-code-bg);
  border-radius: ${radii.sm}px;
  background: var(--lp-code-bg);
}
.cm-lp-preview-frame {
  display: block;
  width: 100%;
  /* A fence may name its own height (height=px in its info string); this is the default without one. */
  height: 620px;
  max-height: 80vh;
  border: 0;
  pointer-events: none;
}
/*
  A MERMAID DIAGRAM — drawn on the note itself, with no card around it: the
  frame is transparent and the diagram is in the note's own ink (see
  diagram.ts). Until it reports a drawing the frame is laid out but invisible,
  because Mermaid measures its labels and a display:none frame measures zero.
  If it cannot be drawn, the fence is shown as plain mono text with one muted
  line saying why.
*/
.cm-lp-diagram-block { padding: 0.5em 0; }
.cm-lp-diagram-frame {
  display: block;
  width: 100%;
  height: 0;
  border: 0;
  visibility: hidden;
  pointer-events: none;
}
.cm-lp-diagram-frame.cm-lp-diagram-drawn { visibility: visible; }
.cm-lp-diagram-source {
  margin: 0;
  font-family: var(--lp-mono);
  font-size: 0.85em;
  white-space: pre-wrap;
  color: var(--lp-content);
}
.cm-lp-diagram-note { color: var(--lp-muted); font-size: 0.85em; padding-top: 4px; }
/*
  A LIVE MOCK (mockFrame/widget.ts): the html-preview look, one hairline box,
  with a header outside the frame that names it and says whether it is Live.
  The header is where a click reaches the editor and brings the source back;
  the body is the mock's, and takes its own clicks. Its height is set by the
  widget before anything loads, and the clip is on the box so nothing the
  page's CSS does can draw over the console.
*/
.cm-lp-mock-block { padding: 0.5em 0; }
.cm-lp-mock {
  overflow: hidden;
  border: 1px solid var(--lp-line);
  border-radius: ${radii.card}px;
  background: var(--lp-raised);
}
.cm-lp-mock-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 10px;
  border-bottom: 1px solid var(--lp-line);
  font-family: var(--lp-body);
  font-size: ${typeScale.meta}px;
  color: var(--lp-muted);
  cursor: text;
}
.cm-lp-mock-name { font-family: var(--lp-mono); font-size: ${typeScale.label}px; color: var(--lp-muted); }
.cm-lp-mock-state { display: inline-flex; align-items: center; gap: 5px; }
.cm-lp-mock-state-mark { display: inline-flex; flex-shrink: 0; width: 14px; height: 14px; color: var(--lp-ok); }
.cm-lp-mock-state-mark svg { display: block; width: 14px; height: 14px; }
.cm-lp-mock-state[data-state="still"] .cm-lp-mock-state-mark { color: var(--lp-warn); }
.cm-lp-html-block-state { margin-left: auto; }
.cm-lp-mock-body { position: relative; max-height: 80vh; background: var(--lp-bg); }
.cm-lp-mock-frame { display: block; width: 100%; height: 100%; border: 0; }
.cm-lp-mock-stopped {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--lp-raised);
  color: var(--lp-content);
  font-family: var(--lp-body);
  font-size: ${typeScale.ui}px;
}
.cm-lp-mock-stopped-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 10px 10px 16px;
  border-radius: ${radii.card}px;
  background: var(--lp-bg);
  box-shadow: 0 8px 28px rgba(0,0,0,0.12), 0 1px 3px rgba(0,0,0,0.08);
}
.cm-lp-mock-reload {
  font: inherit;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--lp-line-strong);
  border-radius: ${radii.sm}px;
  background: var(--lp-bg);
  color: var(--lp-heading);
  cursor: pointer;
}
.cm-lp-mock-loading { padding: 12px; color: var(--lp-muted); font-family: var(--lp-body); font-size: ${typeScale.meta}px; }
.cm-lp-mock-gap {
  padding: 10px 12px;
  border: 1px dashed var(--lp-line-strong);
  border-radius: ${radii.card}px;
  color: var(--lp-muted);
  font-family: var(--lp-body);
  font-size: ${typeScale.ui}px;
}
.cm-lp-mock-gap-name { font-family: var(--lp-mono); }
/*
  A quote: italic, in the second ink. The bar is on each line (cm-lp-quote-line),
  so a wrapped quote carries it down its whole height.
*/
.cm-lp-quote {
  color: var(--lp-muted);
  font-style: italic;
}
:is(#root, .cm-lp-root) .cm-line.cm-lp-quote-line { border-left: 2px solid var(--lp-heading); padding-left: 16px; }
/*
  A CALLOUT: an Obsidian blockquote that opens with [!type], drawn as one quiet
  fill with a small bold line at its head and no edge (Quiet, approved by the
  owner 2026-12-22, over the outlined card of 2026-09-30). The fill is on each
  line, so the head line carries the top corners and the tail line the bottom
  ones, and a one-line callout carries both.

  The head says the author's title, or the type's name when there is none. The
  type in front of a title is kept for a screen reader and not drawn.

  With the caret anywhere inside, the head line is the Markdown it is, small
  and mono, so what somebody is editing is what they see. See the engaged pass
  in decorations.ts.

  Still NO PER-TYPE COLOUR: each would be another --lp-* token crossing the
  WebView bridge.
*/
.cm-lp-callout { background: var(--lp-code-bg); color: var(--lp-content); font-style: normal; }
/*
  The inner padding has to outrank the two hosts' own reset of every line's
  padding (#root .cm-line on the phone, .cm-lp-root .cm-line on the web).
  :is() takes the id's weight, so this wins on both without either host
  knowing about callouts.
*/
:is(#root, .cm-lp-root) .cm-line.cm-lp-callout { padding-left: 16px; padding-right: 16px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-callout-head { padding-top: 12px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-callout-tail { padding-bottom: 12px; }
.cm-lp-callout .cm-lp-quote { color: inherit; font-style: inherit; border-left: 0; padding-left: 0; }
.cm-lp-callout-head {
  border-top-left-radius: ${radii.sm}px;
  border-top-right-radius: ${radii.sm}px;
  font-family: var(--lp-ui);
  font-size: ${typeScale.ui}px;
  line-height: 20px;
}
.cm-lp-callout-tail {
  border-bottom-left-radius: ${radii.sm}px;
  border-bottom-right-radius: ${radii.sm}px;
}
.cm-lp-callout-head .cm-lp-quote { color: var(--lp-heading); font-weight: 600; }
.cm-lp-callout-head .cm-lp-link { color: var(--lp-heading); text-decoration: none; }
.cm-lp-callout-badge {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.cm-lp-callout-icon { display: none; }
.cm-lp-callout-type { color: var(--lp-heading); font-weight: 600; font-style: normal; }
.cm-lp-callout-arrow { color: var(--lp-muted); display: inline-block; margin-left: 4px; vertical-align: -0.05em; }
.cm-lp-callout-arrow svg { display: block; }
/* Clicked in: the head line is its own Markdown, small and mono. */
.cm-lp-callout-source,
.cm-lp-callout-source .cm-lp-quote,
.cm-lp-callout-source .cm-lp-link {
  color: var(--lp-muted);
  font-family: var(--lp-mono);
  font-size: 0.85em;
  font-weight: 400;
  text-decoration: none;
}
/*
  A link to a note: regular weight, and underlined only while it is pointed at
  or focused, so a page of them reads as prose.
*/
.cm-lp-link { color: var(--lp-link); text-decoration: none; font-weight: 400; }
.cm-lp-link:hover, .cm-lp-link:focus-visible {
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
}
/*
  A list item's indent is arithmetic rather than taste, and it is not here: the
  padding and the negative text-indent are one number set per line by the
  decoration, because it depends on how wide that item's own marker is, so the
  first line starts at the margin with its marker and every wrapped line clears
  it. See hangingIndents. What is here is only the marker's colour.
*/
.cm-lp-list-mark { color: var(--lp-muted); }
/*
  Both widgets are as wide as the step they stand in for (LIST_STEP and
  TASK_STEP in lists.ts), so the hanging indent stays true on a wrapped line.

  ## text-indent: 0 is not tidying, it is the whole of "bullets look broken"

  The hanging indent is padding-left:Nch with text-indent:-Nch on the line,
  which puts the first line's content back at the margin and every wrapped line
  clear of the marker. TEXT-INDENT IS INHERITED, and both of these are
  inline-level boxes with their own inner line box — so each widget applied the
  line's negative indent a second time, inside itself. Measured in a browser at
  390pt: the bullet glyph drew at -20.4px, a full indent OUTSIDE the reading
  margin, while the text after it started correctly at 10.2px. A bullet adrift
  in the left gutter, a third of an inch from the line it belongs to — and a
  nested item, whose indent is twice as deep, drew its bullet off the left edge
  of the screen entirely.

  An ordered list was never affected and that is the tell: "1." is real text,
  not a widget, so it took the indent once and landed correctly. Only what was
  replaced went wrong.
*/
.cm-lp-bullet {
  display: inline-block;
  box-sizing: border-box;
  width: 24px;
  padding-left: 7px;
  text-indent: 0;
  color: var(--lp-soft);
}
/* Libron's space is 478/2000 em. Reserve it inside the hanging indent
   while leaving the character itself in the same text node as the words. */
.cm-lp-li { --lp-list-space: 0.239em; }
.cm-lp-bullet.cm-lp-bullet-spaced { width: calc(24px - var(--lp-list-space)); }
.cm-lp-task.cm-lp-task-spaced { width: calc(28px - var(--lp-list-space)); }
/* A number: the author's own characters, in the room orderedStep gives them (set on the mark). */
.cm-lp-number {
  display: inline-block;
  box-sizing: border-box;
  text-indent: 0;
  white-space: pre;
  /* Against the words, so 9 and 10 end in one line. */
  text-align: right;
  color: var(--lp-soft);
  font-variant-numeric: tabular-nums;
}
/*
  The checkbox, and the reason it is drawn rather than written.

  It used to be the character U+2610, which is text: it takes the body font's
  weight, it is a different shape in every font that has it, plenty of fonts do
  not have it at all, and none of them looks like something you press. A border
  and a radius do not depend on a font being installed.

  A 16px box at the text's left edge and 12 of air after it. The press reaches
  past the box on every side, so a finger does not have to hit 16px.
*/
.cm-lp-task {
  display: inline-block;
  position: relative;
  /* Inherited text-indent, for .cm-lp-bullet's reason. */
  text-indent: 0;
  width: 28px;
  cursor: pointer;
  /* The press is the whole point; the system callout is the other thing that
     answers a long press over it. */
  -webkit-touch-callout: none;
}
.cm-lp-task::before { content: ""; position: absolute; inset: -10px 0 -10px -14px; }
.cm-lp-task-box {
  position: relative;
  display: inline-block;
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  border: 1.5px solid var(--lp-soft);
  border-radius: 4px;
  vertical-align: -2.5px;
}
/*
  The tick: two borders on a rotated box, which is the construction that needs
  no font and no image. White in a filled box, the app's own check box (Dev, 2026-12-24).
*/
.cm-lp-task-on .cm-lp-task-box { background: var(--lp-check); border-color: var(--lp-check); }
.cm-lp-task-on .cm-lp-task-box::after {
  content: "";
  position: absolute;
  left: 4px;
  top: 0;
  width: 5px;
  height: 9px;
  box-sizing: border-box;
  border: solid var(--lp-check-ink);
  border-width: 0 1.8px 1.8px 0;
  transform: rotate(42deg);
}
/*
  A finished task, drawn as finished: struck through and in the second ink, so
  somebody can skim a list for what is left and still read what is done.
*/
.cm-lp-task-done {
  color: var(--lp-soft);
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}
/*
  THE AIR BETWEEN BLOCKS (rhythm.ts). A gap is a blank line drawn this tall; a
  space is a written line with this much above it. Padding, never a margin:
  CodeMirror measures a line without its margins.
*/
.cm-lp-gap-8 { line-height: 8px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-space-8 { padding-top: 8px; }
.cm-lp-gap-16 { line-height: 16px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-space-16 { padding-top: 16px; }
.cm-lp-gap-24 { line-height: 24px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-space-24 { padding-top: 24px; }
.cm-lp-gap-32 { line-height: 32px; }
:is(#root, .cm-lp-root) .cm-line.cm-lp-space-32 { padding-top: 32px; }`;
