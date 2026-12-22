/**
 * A share link's card, as one SVG: Tex on notebook paper for a note, a sketched
 * folder on blueprint, Tex with a checklist on graph paper for a form.
 *
 * **No words are drawn on it.** The app showing the link prints its title under
 * the picture, and the page itself asks anyone who has to sign in (Dev,
 * 2026-12-22, SUPA-284: "why does it need text at all"). So the picture says
 * what kind of thing the link opens and nothing about whose it is, and there is
 * no font to miss a letter.
 *
 * Pure, and separate from the `"use node"` action that renders it, so it can be
 * tested without a renderer.
 */

import type { TexPose } from "@context/shared/src/ink/texPoses.cjs";
import { poseOf, type NoteBoard } from "@context/shared/src/notePreview.cjs";
import { hashTitle } from "./cardKey";
import { FOLDER_SKETCH, FOLDER_SKETCH_VIEW } from "./folderSketch";
import { backdropSvg, cornerSvg, NOTE_CARD_HEIGHT, NOTE_CARD_WIDTH } from "./noteCardArt";

/** 1200x630 — what `preview.ts` advertises in `og:image:width/height`. */
export const CARD_WIDTH = NOTE_CARD_WIDTH;
export const CARD_HEIGHT = NOTE_CARD_HEIGHT;

/** What the link opens, from the share row and never from the note: `collect` mode is a form, `entryKind` is a folder. */
export type CardKind = "note" | "folder" | "form";

const BOARD_OF: Readonly<Record<CardKind, NoteBoard>> = { note: "notebook", folder: "blueprint", form: "graph" };

/**
 * The kind the card actually draws. **A folder with nothing team-visible inside
 * it draws as a note**, so a card never says, permanently, "this is a folder,
 * and there is nothing in it for you".
 */
export function drawnKind(kind: CardKind, children: readonly string[]): CardKind {
  return kind === "folder" && children.length === 0 ? "note" : kind;
}

/** What Tex does when a note's title fits none of his poses. Not waving, which is the invite's. */
const ANY_NOTE: readonly TexPose[] = ["reading", "coffee", "idea"];

/** Tex acting out the note's title, or one of three poses picked by it, so a title always gets the same one. */
export function notePose(title: string): TexPose {
  return poseOf(title, "") ?? ANY_NOTE[parseInt(hashTitle(title), 16) % ANY_NOTE.length]!;
}

/**
 * The picture a share's link shows, by name. The edge keeps every one of them
 * (`infra/router/src/preview/shareCards.ts`), so a link's card needs no render
 * and no bucket, and a new design reaches every link already shared.
 */
export function shareCardName(
  share: { mode?: string; entryKind?: string; previewChildren?: readonly string[] },
  title: string,
): string {
  const kind = cardKindOf(share);
  return kind === "note" ? `note-${notePose(title)}` : kind;
}

/**
 * What kind of thing a link opens, from the row and only from the row.
 *
 * `collect` first, because a collect link is always over a note and would
 * otherwise read as one. A link for anyone says it is over a folder; a team
 * link's row does not (`mintTeamShare`), and is known by the names listed from
 * inside it. A team folder with nothing its team can see therefore looks like a
 * note, which never says there is nothing in it for them.
 */
export function cardKindOf(share: { mode?: string; entryKind?: string; previewChildren?: readonly string[] }): CardKind {
  if (share.mode === "collect") return "form";
  return share.entryKind === "folder" || (share.previewChildren ?? []).length > 0 ? "folder" : "note";
}

/** Tex's box on the card. */
const TEX = { width: 500, height: 487.5 };

/** The middle of each drawing inside that box: a prop held out to one side moves it. */
const POSE_CENTRE: Readonly<Record<TexPose, readonly [number, number]>> = {
  waving: [271, 263],
  reading: [254, 290],
  checklist: [297, 282],
  coffee: [303, 252],
  idea: [237, 200],
  trip: [243, 275],
  painting: [307, 282],
  calendar: [298, 253],
  money: [306, 282],
  cooking: [272, 227],
};

/** Tex in `pose`, his drawing centred on `x`. The box does not clip, because a mug held out reaches past it. */
function tex(board: NoteBoard, pose: TexPose, x: number): string {
  const [cx, cy] = POSE_CENTRE[pose];
  const place = `x="${x - cx}" y="${CARD_HEIGHT / 2 - cy}" width="${TEX.width}" height="${TEX.height}" overflow="visible"`;
  return cornerSvg(board, pose).replace("<svg ", `<svg ${place} `);
}

function folder(): string {
  const { x, y, width, height } = FOLDER_SKETCH_VIEW;
  const size = { width: 400, height: (400 * height) / width };
  const place = `x="${(CARD_WIDTH - size.width) / 2}" y="${(CARD_HEIGHT - size.height) / 2}" width="${size.width}" height="${size.height}"`;
  return `<svg ${place} viewBox="${x} ${y} ${width} ${height}">${FOLDER_SKETCH}</svg>`;
}

/** The picture named `card` (`shareCardName`). */
export function shareCardSvg(card: string): string {
  if (card === "folder" || card === "form") return cardSvg(card);
  return cardSvg("note", card.slice("note-".length) as TexPose);
}

/** The card. No title reaches it: a note's only chose what Tex does. */
export function cardSvg(kind: CardKind, pose: TexPose = "reading"): string {
  const board = BOARD_OF[kind];
  const drawing =
    kind === "folder"
      ? folder()
      : kind === "form"
        ? tex(board, "checklist", CARD_WIDTH / 2)
        : // A little right of the middle, for the notebook's margin.
          tex(board, pose, CARD_WIDTH / 2 + 25);
  return backdropSvg(board).replace(/<\/svg>$/, `${drawing}</svg>`);
}
