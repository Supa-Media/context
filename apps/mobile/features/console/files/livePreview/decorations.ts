/**
 * The decoration pass: `decorationsFor`, the one pure function from an
 * `EditorState` to the whole Live Preview `DecorationSet`. Every other module
 * under `livePreview/` is something this reads; nothing reads this but the
 * extension and the tests.
 *
 * The order in which it collects line, style, done-task and hide/replace
 * decorations is the order in the original file, unchanged.
 *
 * Part of the Live Preview extension; `../livePreview.ts` is the facade that
 * re-exports the public names and holds the module map.
 */

import { RangeSet, type EditorState, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { FormWidget, formFences, formHost } from "../formBlock";
import { ListWidget } from "../listBlock/widget";
import { listFences, listHost } from "../listBlock/model";
/*
  Images are a separate module for the reason `formBlock.ts` is one: the grammar
  and the gestures are testable without a tree, and this file is already the
  longest in the console. What lands here is only the two things that have to be
  decided in one place — which lines the reveal rule hides, and that a block
  widget's range is nobody else's to decorate.
*/
import {
  imageRowDecoration,
  imageRows,
  imageHost,
  imageSelection,
  type ImageRow,
} from "../imageBlock";
import { hiddenEmbeds, inlineImageDecorations, inlineImages } from "../imageBlock/inline";
import { CalloutArrowWidget, CalloutBadgeWidget, CalloutTitleWidget, callouts, plainQuotes } from "./callouts";
import { CastWidget, castFences } from "./castBlock";
import { JoinWidget, joinFences } from "./joinBlock";
import { quietHeadings, revealSelection } from "./engagement";
import { PIPE_DIALECT } from "./gridDialect";
import { drawnForTyping } from "./typingSoon";
import { markSelection, symbolsHidden } from "./symbols";
import { footnoteAt } from "./footnotes";
import { frontmatterBlock, frontmatterHidden, frontmatterLine, frontmatterRange } from "./frontmatter";
import { htmlPreviews } from "./htmlPreview";
import { drawnMockEmbeds, mockDecorations } from "../mockFrame/decorate";
import { stillBlocks, stillDecorations } from "../mockFrame/still";
import { MermaidWidget, diagramHost, mermaidFences } from "./diagram";
import { LIST_SPACE } from "./listMetrics";
import { completedTasks, hangingIndents, listGlyphs, orderedMarks } from "./lists";
import { fenceLines, ruleLines } from "./fences";
import { rhythmLines } from "./rhythm";
import { titleRange } from "./titleRange";
import { BulletWidget, TaskWidget } from "./listWidgets";
import {
  hiddenMarkRanges,
  isBracketedText,
  selectionTouches,
  styleClassFor,
  wikiLinkExtent,
} from "./reveal";
import { tableGrids, tableLines } from "./tableModel";
import { TableGridWidget } from "./tableWidget";
import { csvFences } from "../csvEmbed/fence";
import { CsvFenceWidget, CsvShowTableWidget } from "../csvEmbed/fenceWidget";
import { CSV_DIALECT } from "../csvEmbed/csvDialect";
import { csvEmbedRows } from "../csvEmbed/model";
import { CsvEmbedWidget } from "../csvEmbed/widget";
import { TableTipWidget, tableTipKey, wantsTableTip } from "../csvEmbed/tip";

const hideMark = Decoration.replace({});

/** Whether a decoration is a hidden mark, which `symbols.ts` makes atomic and deletes around. */
export const isHiddenMark = (value: Decoration): boolean => value === hideMark;

/**
 * Build the full decoration set for a state.
 *
 * Two passes over one iteration: styling is unconditional (a heading is drawn
 * large whether or not the cursor is in it — that is the "live" in Live
 * Preview), and hiding is conditional on the selection.
 *
 * Mark decorations must be added before replace decorations at the same
 * position, which is why styles and hides are collected separately and
 * concatenated rather than pushed as they are found.
 */
export function decorationsFor(state: EditorState): DecorationSet {
  const tree = syntaxTree(state);
  const selection = revealSelection(state);
  /*
    The selection the marks follow: the same, or none while Show Markdown is
    off (`symbols.ts`). The frontmatter and the blocks edited as their source
    keep `selection`.
  */
  const marks = markSelection(state);

  /*
    Frontmatter is decided from the text, before the tree is consulted, and
    everything the tree says inside it is discarded — see `frontmatterRange`.
    The grammar has no frontmatter node, so without this a note's metadata is
    drawn as a paragraph between two rules (and, before setext headings were
    dropped, as its largest heading).
  */
  const doc = state.doc.toString();
  const front = frontmatterRange(doc);
  /*
    The block plus the blank lines under it — see `frontmatterBlock`. Used for
    both halves of the fold, so the range that is hidden is the same range that
    reveals when the caret reaches it: a caret on a blank line that is not on
    screen would otherwise be a caret nothing could put anywhere.
  */
  const frontBlock = frontmatterBlock(doc);
  /*
    Passed to the three list/table passes below rather than recomputed by each
    of them, which is not only tidiness: `frontmatterRange` reads the whole
    document as a string, and this runs on every keystroke and every cursor
    move. One read, four consumers.
  */
  const frontEnd = front === null ? 0 : front.to;

  /**
   * Whether the block is on screen at all.
   *
   * **It used to always be**, drawn small and dim, and the argument for that
   * was "metadata a person may need to edit" — which is right about *editing*
   * and was answering a question nobody asked about *reading*. Measured in
   * Chromium at 1440×900 against the console's own demo note: `---`,
   * `updated: 2026-08-26`, `status: active`, `---`, four lines of filing above
   * the note's own title, on every note anybody had ever filed anything on.
   * Dim is not the same as out of the way.
   *
   * So it follows the rule every other mark in this file follows: hidden while
   * you are reading, there the moment the selection reaches it. Arrowing up
   * from the first line, clicking where it is, or a ⌘A all put the caret in
   * range and the block comes back in full, editable, with its own small-and-
   * dim styling — which is what keeps the editor the one thing in the product
   * that can change a note's metadata (`NoteEditor`'s `Properties` is a
   * reader, and `frontmatter.ts` argues why there is no YAML writer here).
   *
   * `selectionTouches` over the whole range rather than per line, because the
   * block is one object: revealing the two keys and not the fences would be
   * the half-hidden state this file's own header calls the worst of both.
   */
  const frontShown = frontBlock !== null && selectionTouches(frontBlock, selection);

  const lines: Range<Decoration>[] = [];
  if (front !== null && frontShown) {
    for (
      let line = state.doc.lineAt(front.from);
      line.from <= front.to;
      line = state.doc.lineAt(line.to + 1)
    ) {
      lines.push(frontmatterLine.range(line.from));
      if (line.to >= state.doc.length) break;
    }
  }

  /*
    A list item's wrapped lines clear its own marker, and a table's lines are
    drawn in the mono face. Both are line decorations, so both join the block
    above rather than the mark pass below — see `hangingIndents` and
    `tableLines`.
  */
  const indents = hangingIndents(state, frontEnd);
  for (const { from, indent, marker, lead } of indents) {
    // A line with no marker keeps its own leading spaces on screen, so it is pulled back by about their width.
    const hang = marker > 0 ? `${marker}px` : `${lead / 4}em`;
    lines.push(
      Decoration.line({
        class: "cm-lp-li",
        attributes: { style: `padding-left:${indent}px;text-indent:-${hang}` },
      }).range(from),
    );
  }
  /*
    The air between blocks: a blank line drawn at the height of the gap it
    stands for, or padding where there is no blank line. See `rhythm.ts`.
  */
  const title = titleRange(state);
  const rhythm = rhythmLines(state, frontEnd, title === null ? null : title.to);
  /*
    A table is either laid out or left as its own pipes, never both: a line
    decoration inside a block replacement is a range set describing two
    different things for the same characters. `tableGrids` is empty unless the
    note is read-only, so an editable note still gets the mono face on every
    row, and a read-only one whose table `readTable` refused falls back to it.
  */
  /*
    The callout box. Line decorations, so they join this block rather than the
    mark pass — and computed here because the marker's own replacement below
    needs the same list and must not read the tree twice.
  */
  const boxes = callouts(state, frontEnd);
  /*
    A callout somebody is working in: the caret anywhere from its first line to
    the end of its last. Its first line is then drawn as the Markdown it is —
    marker, title and link target — because "the md format doesn't show when I
    click over it" was the report, and a title that stays a widget under the
    caret is a title nobody can see to edit. Per callout, not per line, unlike
    the `>` below: the source line is the callout's own name, and it should not
    blink in and out as the caret moves down through the text.
  */
  const headLine = (box: (typeof boxes)[number]) => state.doc.lineAt(box.lines[0]!);
  const boxEnd = (box: (typeof boxes)[number]) =>
    state.doc.lineAt(box.lines[box.lines.length - 1]!).to;
  const engaged = new Set(
    boxes.filter((box) => selectionTouches({ from: box.lines[0]!, to: boxEnd(box) }, marks)),
  );
  const insideEngagedHead = (pos: number): boolean =>
    [...engaged].some((box) => {
      const head = headLine(box);
      return pos >= head.from && pos <= head.to;
    });
  for (const box of boxes) {
    const editing = engaged.has(box);
    box.lines.forEach((from, index) => {
      const classes = ["cm-lp-callout"];
      if (index === 0) classes.push("cm-lp-callout-head");
      if (index === box.lines.length - 1) classes.push("cm-lp-callout-tail");
      if (editing) classes.push("cm-lp-callout-editing");
      if (editing && index === 0) classes.push("cm-lp-callout-source");
      lines.push(Decoration.line({ class: classes.join(" ") }).range(from));
    });
  }

  const grids = tableGrids(state, frontEnd);
  const insideGrid = (pos: number): boolean =>
    grids.some((grid) => pos >= grid.from && pos < grid.to);
  for (const from of tableLines(state, frontEnd)) {
    if (insideGrid(from)) continue;
    lines.push(Decoration.line({ class: "cm-lp-table" }).range(from));
  }

  for (const line of rhythm) {
    if (insideGrid(line.from)) continue;
    lines.push(Decoration.line({ class: `cm-lp-${line.kind} cm-lp-${line.kind}-${line.size}` }).range(line.from));
  }

  /*
    A finished task's text, drawn as finished. In the *unconditional* pass and
    not with the box, because being done is what the note says rather than
    markup somebody is editing — see `completedTasks`. Collected here so it
    sorts with the other marks; `styles` below is built in tree order and this
    is not.
  */
  const doneText = completedTasks(state, frontEnd).map((range) =>
    Decoration.mark({ class: "cm-lp-task-done" }).range(range.from, range.to),
  );

  /*
    A fence tagged `html-preview` is replaced wholesale by the diagram it
    describes — see `htmlPreviews`. Computed before the two passes below because
    both of them have to keep out of the range it swallows: a mark decoration or
    a hidden ```` ``` ```` sitting inside a block replacement is a range set
    describing two different things for the same characters, and the note that
    has both is the one that would find out.
  */
  const previews = htmlPreviews(state, frontEnd);
  /*
    A `form` fence is replaced the same way, and by the same rule about the two
    passes below keeping out of it — see `formFences`. It is a separate list
    rather than another kind of `HtmlPreview` because the two are opposites at
    the point that matters: a diagram is drawn from markup the note supplies and
    must be sandboxed away from this document, and a form is built from a parsed
    declaration and has to live *in* it to be usable.

    Empty unless the note is read-only, which is the whole of the reveal rule
    for forms.
  */
  const forms = formFences(state, frontEnd);
  /*
    A `list` fence is replaced the same way; it gives its source back when the
    caret reaches it, like a diagram — see `listFences`.
  */
  const lists = listFences(state, frontEnd);
  /*
    A line that is nothing but image embeds is drawn as the images — see
    `imageRows`. Third in the list of block replacements and under the same rule
    as the other two: the passes below keep out of the range it swallows, and it
    withdraws the moment the selection reaches the line, because a width you
    cannot see is a width you cannot edit by hand.
  */
  /*
    Images do not follow the reveal rule, which is the one exception in this
    file and is argued in `imageRows`: the markup of an image is a filename
    nobody types, and clicking a picture to have it turn back into
    `![[paste-….png]]` was reported as "really weird" the day it shipped. The
    toolbar on the selected image is what replaced it.
  */
  const rows: ImageRow[] = imageRows(state, frontEnd);
  /* A line that is one CSV embed is drawn as the table's first rows, under the reveal rule — see `csvEmbedRows`. */
  const tables = csvEmbedRows(state, frontEnd);
  /* A ```csv fence is drawn as the same table from the rows in the note, under the same rule — see `csvFences`. */
  const csvBlocks = csvFences(state, frontEnd);
  /*
    A `cast` fence — the homepage's demo script — folds to one row while the
    caret is elsewhere, under the frontmatter's rule — see `castFences`.
  */
  const casts = castFences(state, frontEnd);
  /* A `join` fence — where the homepage's waitlist field goes — see `joinFences`. */
  const joins = joinFences(state, frontEnd);
  /* A `mermaid` fence, drawn by a sandboxed frame where a host provides one — see `mermaidFences`. */
  const diagrams = mermaidFences(state, frontEnd);
  /* A `![[name.html]]` line, a live mock in its own file, where a host provides the sandbox. */
  const mockEmbeds = drawnMockEmbeds(state, frontEnd);
  /* An `html-block` fence, an author's HTML with its scripts off, where a host names the separate address. */
  const stills = stillBlocks(state, frontEnd);
  const insidePreview = (pos: number): boolean =>
    previews.some((preview) => pos >= preview.from && pos < preview.to) ||
    stills.some((still) => pos >= still.from && pos < still.to) ||
    mockEmbeds.some((embed) => pos >= embed.from && pos < embed.to) ||
    diagrams.some((diagram) => pos >= diagram.from && pos < diagram.to) ||
    forms.some((form) => pos >= form.from && pos < form.to) ||
    lists.some((list) => pos >= list.from && pos < list.to) ||
    rows.some((row) => pos >= row.from && pos < row.to) ||
    tables.some((table) => pos >= table.from && pos < table.to) ||
    csvBlocks.some((block) => pos >= block.from && pos < block.to) ||
    casts.some((cast) => pos >= cast.from && pos < cast.to) ||
    joins.some((join) => pos >= join.from && pos < join.to) ||
    insideGrid(pos);

  // Pictures on a line that also has words: drawn under them, the embed's own text put away (`imageBlock/inline.ts`).
  const inline = inlineImages(state, frontEnd).filter(({ row }) => !insidePreview(row.from));
  const embedsAway = hiddenEmbeds(state, inline);
  const insideEmbed = (pos: number): boolean => embedsAway.some((embed) => pos >= embed.from && pos < embed.to);

  /*
    THE MARKERS THIS PASS IS ACTUALLY REPLACING, and why the rest of the file
    has to keep out of them.

    `[!bible]` is a callout marker to Obsidian and a **shortcut link** to lezer,
    which is precisely how the reported bug looked the way it did: the brackets
    were hidden as `LinkMark`s and `!bible` was painted `cm-lp-link`, leaving one
    blue underlined word in front of the reference. Replacing the marker without
    taking those out does not fix it, it doubles it — two decorations describing
    the same characters, which this file warns about for tables and previews and
    is the same hazard one span wide. Measured: the note came out reading
    `> hn 3:16 - NIV`, three characters eaten by the overlap.

    Empty for a marker the caret is inside, because that one is not being
    replaced — it is revealed, and a revealed `[!bible]` should be marked up
    exactly as the text it is.

    Only the *hides* consult this, not the styles. A first version filtered both
    and the style half was unobservable: a `Decoration.mark` over a range that a
    `Decoration.replace` covers has no text left to paint, so `!bible` keeping
    its `cm-lp-link` class changes nothing anybody can see. Sabotaging it
    reddened no test, which is this repo's own definition of a guard that is not
    one, so it came back out.
  */
  const hiddenMarkers = boxes
    .filter((box) => !engaged.has(box))
    .map((box) => box.marker)
    .filter((marker) => !selectionTouches(marker, marks) && !insidePreview(marker.from));
  const insideMarker = (pos: number): boolean =>
    hiddenMarkers.some((marker) => pos >= marker.from && pos < marker.to);
  /** Where a `[title](url)` that starts a callout's title ends, if one does. */
  const titleLinkEnd = (from: number, to: number): number | null => {
    const node = tree.resolveInner(from, 1);
    for (let at: typeof node | null = node; at !== null; at = at.parent) {
      if (at.name === "Link" && at.from === from && at.to <= to && at.getChild("URL") !== null) {
        return at.to;
      }
    }
    return null;
  };

  for (const line of fenceLines(state, frontEnd)) {
    if (!insidePreview(line.from)) lines.push(Decoration.line({ class: line.className }).range(line.from));
  }
  // `---` is a hairline, and its own three characters while the caret is on it.
  const rules = ruleLines(state, frontEnd).filter((rule) => !insidePreview(rule.from));
  for (const rule of rules) {
    const drawn = selectionTouches(rule, marks) ? "" : " cm-lp-hr-drawn";
    lines.push(Decoration.line({ class: `cm-lp-hr${drawn}` }).range(state.doc.lineAt(rule.from).from));
  }

  const styles: Range<Decoration>[] = [];
  const footnoteMarks: Range<Decoration>[] = [];
  tree.iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      const className = styleClassFor(node.name);
      if (className === null) return;
      if (node.to <= node.from) return;
      // Inside the frontmatter the tree is describing a heading that is not
      // one. Drawn plain instead, by the line decoration above.
      if (front !== null && node.from < front.to) return;
      if (insidePreview(node.from)) return;
      // Words in brackets are not a link — see `isBracketedText`.
      if (isBracketedText(node.node, state.doc)) return;
      // A #tag being typed or edited is drawn as the text it is, like any mark the caret is in.
      if (node.name === "Tag" && selectionTouches(node, marks)) return;
      const footnote = node.name === "Link" ? footnoteAt(state.doc, node.from, node.to) : null;
      if (footnote !== null) {
        styles.push(Decoration.mark({ class: "cm-lp-footnote" }).range(node.from, node.to));
        if (footnote.answers !== null) lines.push(Decoration.line({ class: "cm-lp-footnote-line" }).range(footnote.answers));
        if (!selectionTouches(node, marks)) footnoteMarks.push(...footnote.hidden.map((mark) => hideMark.range(mark.from, mark.to)));
        return;
      }
      // A wiki link is painted brackets and all — see `wikiLinkExtent`.
      const { from, to } = wikiLinkExtent(node, state.doc);
      styles.push(Decoration.mark({ class: className }).range(from, to));
    },
  });

  // `hiddenMarkRanges` excludes the frontmatter itself — see its own comment.
  // And a heading tapped on a touch screen keeps its `#` — see `caretInput`.
  const hides = hiddenMarkRanges(tree, selection, state.doc.length, state.doc, {
    quietHeadings: quietHeadings(state),
    never: symbolsHidden(state),
  })
    .filter(
      (range) =>
        !insidePreview(range.from) &&
        !insideMarker(range.from) &&
        !insideEmbed(range.from) &&
        !insideEngagedHead(range.from),
    )
    .map((range) => hideMark.range(range.from, range.to));

  /*
    The frontmatter block, put away while the caret is elsewhere — see
    `frontShown` above for why, and `frontmatterHidden` for why it is a block
    decoration. First in the set because it starts at position 0 and
    `RangeSet.of` wants document order; everything `hiddenMarkRanges` returned
    is after `front.to`, which its own comment is about.
  */
  if (frontBlock !== null && !frontShown) {
    hides.unshift(frontmatterHidden.range(frontBlock.from, frontBlock.to));
  }

  /*
    `block: true` because this stands in for whole lines rather than for a run
    of characters inside one — which is also why `htmlPreviews` refuses a fence
    that does not start at the margin. Live in the sandbox where a host gives
    one, a still preview where none does (`mockFrame/decorate.ts`).
  */
  hides.push(...mockDecorations(state, previews, mockEmbeds));
  hides.push(...stillDecorations(state, stills));

  const diagramFrame = state.facet(diagramHost);
  for (const diagram of diagrams) {
    if (diagramFrame === null) break;
    hides.push(
      Decoration.replace({
        widget: new MermaidWidget(diagram.source, diagramFrame.frameUrl),
        block: true,
      }).range(diagram.from, diagram.to),
    );
  }

  /*
    The host is read off the state rather than passed in, so `decorationsFor`
    stays a pure function of it — see `formHost`. A surface that configured none
    yields `null`, and the widget draws with its button disabled.
  */
  const host = state.facet(formHost);
  for (const form of forms) {
    hides.push(
      Decoration.replace({
        widget: new SpacedFormWidget(form, host),
        block: true,
      }).range(form.from, form.to),
    );
  }

  const listHostRef = state.facet(listHost);
  for (const list of lists) {
    hides.push(
      Decoration.replace({
        widget: new ListWidget(list, listHostRef),
        block: true,
      }).range(list.from, list.to),
    );
  }

  for (const cast of casts) {
    hides.push(
      Decoration.replace({ widget: new CastWidget(cast.steps), block: true }).range(
        cast.from,
        cast.to,
      ),
    );
  }

  for (const join of joins) {
    hides.push(
      Decoration.replace({ widget: new JoinWidget(), block: true }).range(join.from, join.to),
    );
  }

  /*
    The images. `editable` comes off the state's own `readOnly` facet rather
    than from a second flag: a viewer who may not write the note gets the row
    drawn and no handles at all, which is `editability`'s rule about a control
    that would only ever fail.
  */
  for (const row of rows) {
    hides.push(
      imageRowDecoration(
        row,
        state.facet(imageHost),
        !state.readOnly,
        state.field(imageSelection, false) ?? null,
      ).range(row.from, row.to),
    );
  }

  hides.push(...inlineImageDecorations(state, inline, embedsAway));

  /*
    And the tables, by the same rule about the passes above keeping out of the
    range a block widget swallows. `tableGrids` has already refused anything
    that does not occupy whole lines.
  */
  const forTyping = drawnForTyping(state);
  for (const grid of grids) {
    hides.push(
      Decoration.replace({
        widget: new TableGridWidget(grid, !state.readOnly, PIPE_DIALECT, forTyping),
        block: true,
      }).range(grid.from, grid.to),
    );
    // A long one gets the "move it to a CSV" tip under it, in the editor only — see `wantsTableTip`.
    const tipKey = tableTipKey(grid.source);
    if (wantsTableTip(grid.rows.length, forTyping, tipKey)) {
      hides.push(Decoration.widget({ widget: new TableTipWidget(grid.rows.length, tipKey), block: true, side: 1 }).range(grid.to));
    }
  }

  const tableHost = state.facet(listHost);
  for (const table of tables) {
    hides.push(
      Decoration.replace({ widget: new CsvEmbedWidget(table, tableHost), block: true }).range(table.from, table.to),
    );
  }

  /*
    While the note can be typed into, a csv block is the same editable grid a pipe table is: a click puts the
    caret in that cell and the table stays drawn (Dev, 2026-12-11). A reader, or a body the grid cannot rewrite
    without losing a cell, gets the drawing it always had.
  */
  for (const block of csvBlocks) {
    const grid = forTyping ? CSV_DIALECT.gridAt(state, block.from) : null;
    const widget = grid === null ? new CsvFenceWidget(block) : new TableGridWidget(grid, !state.readOnly, CSV_DIALECT, forTyping);
    hides.push(Decoration.replace({ widget, block: true }).range(block.from, block.to));
  }
  // A csv block showing its Markdown keeps its caption under it, with the way back to the table.
  if (!state.readOnly) {
    for (const block of csvFences(state, frontEnd, true)) {
      hides.push(Decoration.widget({ widget: new CsvShowTableWidget(block), block: true, side: 1 }).range(block.to));
    }
  }

  /*
    The `[!type]` marker, taken off the screen — the whole of what looked wrong
    in the report. With a title the author wrote it is hidden outright; without
    one it is replaced by the type, because hiding it whole would leave an empty
    `> ` reading as a blank first line rather than as a heading.

    Under the same reveal rule as every other mark here: the caret inside it
    brings it back, or the type could not be edited. `selectionTouches` is the
    same predicate `hiddenMarkRanges` uses, so the two cannot disagree about
    what "inside" means.
  */
  for (const box of boxes) {
    if (insideMarker(box.marker.from)) {
      hides.push(
        Decoration.replace({
          widget:
            box.title === null
              ? new CalloutTitleWidget(box.type)
              : new CalloutBadgeWidget(box.type),
        }).range(box.marker.from, box.marker.to),
      );
      /*
        The ↗ after a title that is a link. The title is drawn in the heading's
        colour with no underline, so without it nothing says it can be clicked.
      */
      const link = box.title === null ? null : titleLinkEnd(box.marker.to, headLine(box).to);
      if (link !== null) {
        hides.push(Decoration.widget({ widget: new CalloutArrowWidget(), side: 1 }).range(link));
      }
    }
    /*
      And the `>` on each line — per line, not per callout, so the caret on one
      line does not bring back the quote marks on the four it is not editing.
      Hidden here rather than in `HIDDEN_MARKS`, which is global.
    */
    for (const mark of box.marks) {
      if (selectionTouches(mark, marks)) continue;
      if (insidePreview(mark.from)) continue;
      hides.push(hideMark.range(mark.from, mark.to));
    }
  }

  /*
    A plain quote: a bar on each line, and its `>` hidden per line under the
    same reveal rule as a callout's. See `plainQuotes`.
  */
  const quotes = plainQuotes(state, frontEnd, new Set(boxes.flatMap((box) => box.lines)));
  for (const from of quotes.lines) {
    if (insidePreview(from)) continue;
    lines.push(Decoration.line({ class: "cm-lp-quote-line" }).range(from));
  }
  for (const mark of quotes.marks) {
    if (selectionTouches(mark, marks)) continue;
    if (insidePreview(mark.from)) continue;
    hides.push(hideMark.range(mark.from, mark.to));
  }

  /*
    Bullets and checkboxes are replacements rather than styles — the characters
    that mean them are taken off the screen and a glyph is drawn instead — so
    they belong with the hides, and they obey the same reveal rule. See
    `listGlyphs`.
  */
  // A nested item's leading spaces: its indent already says how deep it is.
  for (const { from, marker, lead } of indents) {
    if (marker > 0 && lead > 0) hides.push(hideMark.range(from, from + lead));
  }
  // Leave the separator in normal text flow. Otherwise an empty item ends
  // inside an inline-block number or beside a non-editable replacement.
  function markerEnd(to: number) {
    return state.doc.sliceString(to - 1, to) === " " ? to - 1 : to;
  }
  for (const mark of orderedMarks(state, frontEnd)) {
    const end = markerEnd(mark.to);
    const width = end < mark.to ? `calc(${mark.width}px - ${LIST_SPACE})` : `${mark.width}px`;
    styles.push(
      Decoration.mark({ class: "cm-lp-number", attributes: { style: `min-width:${width}` } }).range(mark.from, end),
    );
  }
  for (const glyph of listGlyphs(state, frontEnd)) {
    if (glyph.kind === "gone") {
      hides.push(hideMark.range(glyph.from, glyph.to));
      continue;
    }
    const end = markerEnd(glyph.to);
    const spaced = end < glyph.to;
    hides.push(
      Decoration.replace({
        widget:
          glyph.kind === "bullet"
            ? new BulletWidget(spaced, state.doc.lineAt(glyph.from).from < glyph.from)
            : new TaskWidget(glyph.checked, spaced),
      }).range(glyph.from, end),
    );
  }

  // `sort: true` because the two lists interleave: a heading's style starts
  // before its own `##` mark ends, so neither list alone is in document order
  // once they are concatenated.
  return RangeSet.of([...lines, ...styles, ...doneText, ...footnoteMarks, ...hides], true);
}

/**
 * The form card inside a block that carries its spacing as padding. The card
 * is bordered, so it cannot trade its margin for padding itself, and CodeMirror
 * measures a block widget without its margins: every line below would take
 * clicks meant for the line above it (`blockWidgetMargins.test.ts`).
 */
class SpacedFormWidget extends FormWidget {
  override toDOM(): HTMLElement {
    const block = document.createElement("div");
    block.className = "cm-lp-form-block";
    block.append(super.toDOM());
    return block;
  }
}
