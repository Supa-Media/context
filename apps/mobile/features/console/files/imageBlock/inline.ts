/**
 * A picture that shares its line with words: `Notes home: ![[a.png]]`.
 *
 * Only a line that is nothing but embeds is a row (`imageRows`), and a row owns
 * its line: dragging or resizing one rewrites it. A line with words in it keeps
 * its words, so its pictures are drawn under them, inside the same line, and
 * carry no handles. The embed's own text is put away like any other symbol: it
 * comes back under the caret only while Show Markdown is on.
 */

import type { EditorState, Range } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { Decoration } from "@codemirror/view";

import { embedsIn, parseImageLine, type ImageRef } from "../imageLine";
import { selectionTouches } from "../livePreview/reveal";
import { markSelection } from "../livePreview/symbols";
import { imageHost, inCode, type ImageRow } from "./model";
import { ImageRowWidget } from "./widget";

const PICTURE = /\.(?:png|jpe?g|gif|webp|heic|heif|avif)$/i;

/** One line with words and pictures: the pictures, and the text that stands for them. */
export interface InlineImages {
  row: ImageRow;
  embeds: { from: number; to: number }[];
}

/**
 * Whether this embed is a picture to draw. A wikilink may name any file, so it
 * has to say it is a picture; `[![badge](a)](b)` is a link's label, not a picture.
 */
function isPicture(text: string, image: ImageRef): boolean {
  if (text[image.from - 1] === "[") return false;
  return PICTURE.test(image.target.split(/[?#]/)[0]);
}

/** A table row's cells are drawn by the table, and a picture cannot go under one of them. */
function inTable(state: EditorState, pos: number): boolean {
  let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, 1);
  for (; node !== null; node = node.parent) if (node.name === "Table") return true;
  return false;
}

/** Every line that has words and at least one picture, outside code and tables. */
export function inlineImages(state: EditorState, frontEnd = 0): InlineImages[] {
  const found: InlineImages[] = [];
  for (let pos = frontEnd; pos <= state.doc.length; ) {
    const line = state.doc.lineAt(pos);
    pos = line.to + 1;
    if (!line.text.includes("![") || parseImageLine(line.text) !== null) continue;
    const images = embedsIn(line.text).filter(
      (image) => isPicture(line.text, image) && !inCode(state, line.from + image.from + 1),
    );
    if (images.length === 0 || inTable(state, line.from + images[0].from + 1)) continue;
    found.push({
      row: {
        from: line.from,
        to: line.to,
        // The embeds alone, so typing in the words beside them never redraws the pictures (`ImageRowWidget.eq`).
        text: images.map((image) => line.text.slice(image.from, image.to)).join(" "),
        line: { images, align: "left", directive: null },
      },
      embeds: images.map((image) => {
        const after = line.text[image.to];
        let from = image.from;
        // The space before it goes too where it would be left doubled or trailing. Only the one: a second is one
        // somebody just typed after the words, and hiding it would put the caret, and the next letter, past the picture.
        if ((after === undefined || after === " ") && line.text[from - 1] === " ") from -= 1;
        // Never the space a list marker or a quote mark needs to stay one.
        if (/^[\s>]*(?:[-*+]|\d+[.)]|>)?(?:\s+\[[ xX]\])?$/.test(line.text.slice(0, from))) from = image.from;
        return { from: line.from + from, to: line.from + image.to };
      }),
    });
  }
  return found;
}

/** The embeds whose text is off the screen: all but the one the caret is in while Show Markdown is on. */
export function hiddenEmbeds(state: EditorState, found: readonly InlineImages[]): { from: number; to: number }[] {
  const marks = markSelection(state);
  return found.flatMap(({ embeds }) => embeds.filter((embed) => !selectionTouches(embed, marks)));
}

const hideEmbed = Decoration.replace({});

/** The pictures at the end of their lines, and the text they replace. */
export function inlineImageDecorations(
  state: EditorState,
  found: readonly InlineImages[],
  hidden: readonly { from: number; to: number }[],
): Range<Decoration>[] {
  const host = state.facet(imageHost);
  return [
    ...hidden.map((embed) => hideEmbed.range(embed.from, embed.to)),
    ...found.map(({ row }) =>
      Decoration.widget({ widget: new InlineImagesWidget(row, host, false, null), side: 1 }).range(row.to),
    ),
  ];
}

/** The same drawing as a row, laid out inside the line it belongs to, so a list, a quote and a callout keep it. */
export class InlineImagesWidget extends ImageRowWidget {
  override toDOM(view: Parameters<ImageRowWidget["toDOM"]>[0]): HTMLElement {
    const wrap = super.toDOM(view);
    wrap.classList.add("cm-lp-images-inline");
    return wrap;
  }
}
