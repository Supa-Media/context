/**
 * A share link's card, as a satori element tree: a note on notebook paper, a
 * folder on blueprint, a form on graph paper (Dev, 2026-12-22, SUPA-284:
 * the near-black card these replace was "extremely ugly"). They are the boards
 * the note cards Tex texts already use, so a chat of links looks like one
 * product.
 *
 * Pure, and separate from the `"use node"` action that renders it, so the
 * layout and the words can be tested without a renderer.
 *
 * satori is not a browser: flexbox and absolute positions only, and every
 * element with element children needs `display: "flex"`. The drawings are SVGs
 * handed to it as images (`noteCardArt.ts`).
 *
 * This file draws what it is handed. What may be named on a card, how many
 * things, and whether the workspace may appear are decided in `shareCard.ts`
 * and `shareTitle.ts`, because a card is copied by every app that unfurls it
 * and cannot be taken back.
 */

import { isNotePath, withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import type { TexPose } from "@context/shared/src/ink/texPoses.cjs";
import { poseOf, type NoteBoard } from "@context/shared/src/notePreview.cjs";
import { backdropSvg, cornerSvg, NOTE_BOARDS, NOTE_CARD_HEIGHT, NOTE_CARD_WIDTH, svgDataUri } from "./noteCardArt";

/** 1200x630 — what `preview.ts` advertises in `og:image:width/height`. */
export const CARD_WIDTH = NOTE_CARD_WIDTH;
export const CARD_HEIGHT = NOTE_CARD_HEIGHT;

/** What the link opens, from the share row and never from the note: `collect` mode is a form, `entryKind` is a folder. */
export type CardKind = "note" | "folder" | "form";

/**
 * How to open the thing, and nothing about what is in it: the picture reaches
 * people the owner never sent it to. A form's differs because it takes answers
 * from people with no account, and "sign in" would contradict its page.
 */
export const CARD_SUBTITLES: Readonly<Record<CardKind, string>> = {
  note: "Sign in to read this note",
  folder: "Sign in to open the folder",
  form: "Fill it in, no account needed",
};

/** What a note card Tex texts says: the person can already open it. */
export const CARD_SUBTITLE_TEXTED = "Open it in Context";

const BOARD_OF: Readonly<Record<CardKind, NoteBoard>> = { note: "notebook", folder: "blueprint", form: "graph" };

export interface CardFacts {
  title: string;
  /**
   * The workspace as `@name`, or `null` for every link whose address does not
   * already carry the handle. Drawing it there would tell everyone the link is
   * forwarded to whose it is; see `shareCard.ts`.
   */
  handle: string | null;
  kind: CardKind;
  /** Up to three team-visible things in a folder, already filtered and bounded (`boundPreviewChildren`). */
  children: readonly string[];
  /** The line at the foot, when not the share's own (`CARD_SUBTITLES`). */
  subtitle?: string;
}

/**
 * The kind the card actually draws. **A folder with nothing team-visible inside
 * it draws as a note**, so a card never says, permanently, "this is a folder,
 * and there is nothing in it for you".
 */
export function drawnKind(kind: CardKind, children: readonly string[]): CardKind {
  return kind === "folder" && children.length === 0 ? "note" : kind;
}

/** Tex with a checklist on a form, the # on a folder, and on a note whatever its title plainly is about, else the #. */
function poseFor(kind: CardKind, title: string): TexPose | null {
  if (kind === "form") return "checklist";
  return kind === "folder" ? null : poseOf(title, "");
}

/** A name as the app's own file list shows it: a note without `.md`, a folder without its slash. */
function shownName(name: string): string {
  if (name.endsWith("/")) return name.slice(0, -1);
  return isNotePath(name) ? withoutTextExtension(name) : name;
}

/** One line at the foot, cut with an ellipsis rather than wrapped. */
function footLine(text: string, left: number, bottom: number, color: string) {
  return {
    type: "div",
    props: {
      style: {
        display: "block",
        position: "absolute",
        left,
        bottom,
        width: CARD_WIDTH - left - 72,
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

/** The card, as satori's element tree. */
export function cardElement(facts: CardFacts) {
  const kind = drawnKind(facts.kind, facts.children);
  const board = BOARD_OF[kind];
  const colors = NOTE_BOARDS[board];
  const ruled = board === "notebook";
  const left = ruled ? 156 : 72;
  const pose = poseFor(kind, facts.title);
  const corner = pose === null ? { right: 72, top: 56, size: 112 } : { right: 44, top: 30, size: 190 };
  const how = facts.subtitle ?? CARD_SUBTITLES[kind];
  return {
    type: "div",
    props: {
      style: { display: "flex", position: "relative", width: CARD_WIDTH, height: CARD_HEIGHT, backgroundColor: colors.ground },
      children: [
        { type: "img", props: { src: svgDataUri(backdropSvg(board)), width: CARD_WIDTH, height: CARD_HEIGHT, style: { position: "absolute", left: 0, top: 0 } } },
        {
          type: "div",
          props: {
            style: {
              display: "block",
              position: "absolute",
              left,
              top: ruled ? 70 : 62,
              width: CARD_WIDTH - left - 280,
              // The sans draws whatever Libron's Latin subset has no glyph for.
              fontFamily: "Libron, Instrument Sans",
              fontSize: 84,
              // On notebook paper each line of the title sits on a ruled line.
              lineHeight: ruled ? "96px" : 1.02,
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
        ...(kind === "folder" ? [footLine(facts.children.map(shownName).join(", "), left, 132, colors.text)] : []),
        footLine(facts.handle === null ? how : `${how}. From ${facts.handle}`, left, 56, colors.text2),
        {
          type: "img",
          props: {
            src: svgDataUri(cornerSvg(board, pose)),
            width: corner.size,
            height: corner.size,
            style: {
              position: "absolute",
              right: corner.right,
              top: corner.top,
              // The # tile is the notebook's own colour, so it needs an edge there.
              ...(ruled && pose === null ? { border: "2px solid rgba(22,24,28,0.12)", borderRadius: 25 } : {}),
            },
          },
        },
      ],
    },
  };
}
