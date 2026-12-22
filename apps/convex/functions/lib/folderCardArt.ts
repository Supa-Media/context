/**
 * A shared folder's card, as a satori element tree: the graph page's blueprint
 * board, the folder's name in Libron, and up to three things inside it. Dev
 * asked for one of the graph view's backgrounds and approved this one
 * (2026-12-22, SUPA-284).
 *
 * Pure, like `cardArt.ts`, which hands a folder's facts here. What may be named
 * and how many is decided before this file (`lib/shareTitle.ts`).
 */

import { isNotePath, withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { backdropSvg, cornerSvg, NOTE_BOARDS, NOTE_CARD_HEIGHT, NOTE_CARD_WIDTH, svgDataUri } from "./noteCardArt";

const LEFT = 72;

export const FOLDER_CARD_SUBTITLE = "Sign in to open the folder";

/** A name as the app's own file list shows it: a note without `.md`, a folder without its slash. */
function shownName(name: string): string {
  if (name.endsWith("/")) return name.slice(0, -1);
  return isNotePath(name) ? withoutTextExtension(name) : name;
}

/** One line at the foot, cut with an ellipsis rather than wrapped. */
function line(text: string, bottom: number, color: string) {
  return {
    type: "div",
    props: {
      style: {
        display: "block",
        position: "absolute",
        left: LEFT,
        bottom,
        width: NOTE_CARD_WIDTH - LEFT * 2,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        fontFamily: "Instrument Sans",
        fontSize: 48,
        color,
      },
      children: text,
    },
  };
}

export function folderCardElement(facts: { title: string; handle: string | null; children: readonly string[]; subtitle?: string }) {
  const colors = NOTE_BOARDS.blueprint;
  const how = facts.subtitle ?? FOLDER_CARD_SUBTITLE;
  return {
    type: "div",
    props: {
      style: { display: "flex", position: "relative", width: NOTE_CARD_WIDTH, height: NOTE_CARD_HEIGHT, backgroundColor: colors.ground },
      children: [
        { type: "img", props: { src: svgDataUri(backdropSvg("blueprint")), width: NOTE_CARD_WIDTH, height: NOTE_CARD_HEIGHT, style: { position: "absolute", left: 0, top: 0 } } },
        {
          type: "div",
          props: {
            style: {
              display: "block",
              position: "absolute",
              left: LEFT,
              top: 62,
              width: NOTE_CARD_WIDTH - LEFT - 280,
              // The sans draws whatever Libron's Latin subset has no glyph for.
              fontFamily: "Libron, Instrument Sans",
              fontSize: 84,
              lineHeight: 1.02,
              letterSpacing: "-0.025em",
              // Room under the last line, so overflow never crops a descender.
              paddingBottom: 24,
              color: colors.text,
              lineClamp: 3,
              wordBreak: "break-word",
              overflow: "hidden",
            },
            children: facts.title,
          },
        },
        line(facts.children.map(shownName).join(", "), 132, colors.text),
        line(facts.handle === null ? how : `${how}. From ${facts.handle}`, 56, colors.text2),
        { type: "img", props: { src: svgDataUri(cornerSvg("blueprint", null)), width: 112, height: 112, style: { position: "absolute", right: LEFT, top: 56 } } },
      ],
    },
  };
}
