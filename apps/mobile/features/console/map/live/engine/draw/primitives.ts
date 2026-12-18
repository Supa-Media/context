import { isolateForDisplay } from "@context/shared/src/displayText.cjs";

import { agentPaint, spareIndexOf } from "../../agentKind";
import { agentShown } from "../../../../faces/botIdentity";
import { DEFAULT_LOOK, type MapLook } from "../../look";
import type { MapPalette } from "../palette";

/**
 * The map's small drawn pieces: faces and bots' tiles, name flags, halo text and
 * note cards. Each takes the context and a palette and draws in screen pixels.
 */

export type Ctx = CanvasRenderingContext2D;

export type Who = { id: string; kind: "person" | "agent"; name: string; bot?: string };

/**
 * A person's picture, or a bot's own logo (`who.kind` "agent", by `faceImages.ts` from the bot directory), or null to
 * draw the silhouette (a bot too, never its initial).
 */
export type FaceFor = (who: Who) => CanvasImageSource | null;

export type Style = {
  palette: MapPalette;
  font: string;
  faceFor: FaceFor | null;
  /** The person's map settings. */
  look: MapLook;
};

export { DEFAULT_LOOK };

export const DEFAULT_FONT = '"Instrument Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

export const fontOf = (style: Style, size: number, weight = 500): string => `${weight} ${size}px ${style.font}`;

/**
 * The map's only way to put words on the canvas. Note titles, folder and
 * workspace names and people's names come out of buckets and accounts we do
 * not control, and canvas text runs the bidi algorithm like any other: one
 * U+202E in a filename would reverse the map's own words after it ("Jon is
 * moving it"). Contained here, at the exit, after any truncation (`fitText`),
 * so a cut never takes the closing isolate off.
 */
export function fillText(ctx: Ctx, text: string, x: number, y: number): void {
  ctx.fillText(isolateForDisplay(text), x, y);
}

export function strokeText(ctx: Ctx, text: string, x: number, y: number): void {
  ctx.strokeText(isolateForDisplay(text), x, y);
}

/** The radius a face is drawn at, before scaling. */
export const FACE_R = 13;

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function circle(ctx: Ctx, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
}

/**
 * A face (person) or an agent, centred on (x, y). People are a round picture
 * with a ground-coloured ring. An agent is who it is, never the app it runs
 * in (Seyi, 2026-12-03 and 2026-12-05; `faces/botIdentity.ts` `agentShown`):
 * a bot is its own logo on a rounded tile, or the faceless mark on one until the
 * logo is read; an unbound connection is its person's face, faded in a
 * dashed ring, never the person's own plain face (Seyi, 2026-12-05). The texting
 * assistant is a round teal badge with a bubble. Never a robot, and never a
 * tint chosen by which AI it is.
 */
export function drawFace(ctx: Ctx, who: Who, x: number, y: number, scale: number, style: Style): void {
  const C = style.palette;
  if (who.kind === "agent" && agentPaint(who.name, C.agent).shape !== "bubble") {
    const shown = agentShown(who.name, who.bot);
    if (shown.kind === "unbound") return drawUnbound(ctx, { id: who.id, kind: "person", name: shown.person }, x, y, scale, style);
    return drawBot(ctx, who, shown.bot.name, x, y, scale, style);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.shadowColor = C.shadow;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  if (who.kind === "person") {
    circle(ctx, 0, 0, FACE_R);
    ctx.fillStyle = C.faceGround;
    ctx.fill();
    ctx.shadowColor = "transparent";
    const img = style.faceFor ? style.faceFor(who) : null;
    ctx.save();
    circle(ctx, 0, 0, FACE_R);
    ctx.clip();
    if (img) ctx.drawImage(img, -FACE_R, -FACE_R, FACE_R * 2, FACE_R * 2);
    else silhouette(ctx, C);
    ctx.restore();
    circle(ctx, 0, 0, FACE_R);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = C.ground;
    ctx.stroke();
  } else {
    // The texting assistant: its round badge.
    const paint = agentPaint(who.name, C.agent);
    circle(ctx, 0, 0, FACE_R);
    ctx.fillStyle = paint.tint;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = C.ground;
    ctx.stroke();
    bubble(ctx, paint.glyph, paint.tint);
  }
  ctx.restore();
}

/** The tint a bot's initial tile is drawn on: one of the spare colours, by the bot's own name, never by its app. */
export function botTint(name: string, style: Style): string {
  const C = style.palette.agent;
  const spare = [C.agentBlue, C.agentPink, C.agentAmber] as const;
  return spare[spareIndexOf(name, spare.length)]!;
}

/** A bot: its logo on a rounded tile once read (`style.faceFor`), else its initial on a tile in its own colour. */
function drawBot(ctx: Ctx, who: Who, name: string, x: number, y: number, scale: number, style: Style): void {
  const C = style.palette;
  const img = style.faceFor ? style.faceFor({ id: who.id, kind: "agent", name, ...(who.bot === undefined ? {} : { bot: who.bot }) }) : null;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.shadowColor = C.shadow;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  roundRect(ctx, -FACE_R, -FACE_R, FACE_R * 2, FACE_R * 2, 7);
  ctx.fillStyle = C.faceGround;
  ctx.fill();
  ctx.shadowColor = "transparent";
  if (img) {
    ctx.save();
    roundRect(ctx, -FACE_R, -FACE_R, FACE_R * 2, FACE_R * 2, 7);
    ctx.clip();
    ctx.drawImage(img, -FACE_R, -FACE_R, FACE_R * 2, FACE_R * 2);
    ctx.restore();
  } else {
    // No logo yet: the same mark a face without a picture gets (UI guide 3), never a letter on a tile.
    ctx.save();
    roundRect(ctx, -FACE_R, -FACE_R, FACE_R * 2, FACE_R * 2, 7);
    ctx.clip();
    silhouette(ctx, C);
    ctx.restore();
  }
  roundRect(ctx, -FACE_R, -FACE_R, FACE_R * 2, FACE_R * 2, 7);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = C.ground;
  ctx.stroke();
  ctx.restore();
}

/** A speech bubble with three dots, the texting assistant's mark, in the tile's own scale. */
function bubble(ctx: Ctx, glyph: string, tint: string): void {
  ctx.save();
  ctx.scale(0.8, 0.8);
  ctx.fillStyle = glyph;
  roundRect(ctx, -8, -7, 16, 11.5, 3.5);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-4.2, 3.8);
  ctx.lineTo(-6.4, 8.4);
  ctx.lineTo(0.2, 4.4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = tint;
  for (const x of [-4.2, 0, 4.2]) {
    circle(ctx, x, -1.25, 1.5);
    ctx.fill();
  }
  ctx.restore();
}

/** Head and shoulders, for a person with no picture yet. */
function silhouette(ctx: Ctx, C: MapPalette): void {
  ctx.fillStyle = C.faceFigure;
  circle(ctx, 0, -3, 4.6);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, 10.5, 9, 7.5, 0, Math.PI, 0);
  ctx.fill();
}

/** Three teal dots bouncing under a face: somebody is typing. */
export function typingDots(ctx: Ctx, x: number, y: number, phase: number, style: Style, still: boolean): void {
  ctx.fillStyle = style.palette.accent;
  for (let i = 0; i < 3; i += 1) {
    const b = still ? 0 : Math.max(0, Math.sin(phase * 8 - i * 0.8));
    circle(ctx, x - 6 + i * 6, y - b * 3, 1.9);
    ctx.fill();
  }
}

export type FlagSize = { w: number; h: number };

export function flagSize(ctx: Ctx, style: Style, text: string, sub: string | null): FlagSize {
  ctx.font = fontOf(style, 12, 600);
  const w = ctx.measureText(text).width;
  let w2 = 0;
  if (sub) {
    ctx.font = fontOf(style, 10.5, 500);
    w2 = ctx.measureText(sub).width;
  }
  return { w: Math.max(w, w2) + 16, h: sub ? 34 : 22 };
}

/** A name tag: the name, and under it what they are doing. */
export function drawFlag(ctx: Ctx, style: Style, x: number, y: number, text: string, sub: string | null): void {
  const C = style.palette;
  const { w, h } = flagSize(ctx, style, text, sub);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.12)";
  ctx.shadowBlur = 6;
  roundRect(ctx, x, y, w, h, 7);
  ctx.fillStyle = C.ground;
  ctx.fill();
  ctx.restore();
  roundRect(ctx, x, y, w, h, 7);
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.text;
  ctx.font = fontOf(style, 12, 600);
  fillText(ctx, text, x + 8, y + 15);
  if (sub) {
    ctx.fillStyle = C.dim;
    ctx.font = fontOf(style, 10.5, 500);
    fillText(ctx, sub, x + 8, y + 28);
  }
}

/** Text with a halo in the bubble colour, so it stays legible over links and dots. */
export function haloText(
  ctx: Ctx,
  style: Style,
  text: string,
  x: number,
  y: number,
  size: number,
  weight: number,
  color: string,
  halo: string = style.palette.zone,
): void {
  ctx.font = fontOf(style, size, weight);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = halo;
  strokeText(ctx, text, x, y);
  ctx.fillStyle = color;
  fillText(ctx, text, x, y);
}

/** The small page icon cards and chips carry. */
export function docIcon(ctx: Ctx, x: number, y: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 6, y);
  ctx.lineTo(x + 9, y + 3);
  ctx.lineTo(x + 9, y + 13);
  ctx.lineTo(x, y + 13);
  ctx.closePath();
  ctx.stroke();
}

/** Shorten `text` with an ellipsis until it fits `max` pixels in the current font. */
export function fitText(ctx: Ctx, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** A note as a card (folders view, and a note in flight between workspaces). */
export function drawCard(
  ctx: Ctx,
  style: Style,
  x: number,
  y: number,
  w: number,
  title: string,
  state: "new" | "fly" | null,
): void {
  const C = style.palette;
  roundRect(ctx, x, y, w, 32, 8);
  ctx.fillStyle = C.ground;
  ctx.fill();
  ctx.strokeStyle = state === "new" ? C.accent : state === "fly" ? C.ink : C.line;
  ctx.lineWidth = state ? 1.5 : 1;
  ctx.stroke();
  ctx.lineWidth = 1;
  docIcon(ctx, x + 12, y + 10, C.dim);
  ctx.fillStyle = C.text;
  ctx.font = fontOf(style, 13, 500);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  fillText(ctx, fitText(ctx, title, w - (state === "new" ? 76 : 44)), x + 30, y + 20.5);
  if (state === "new") {
    ctx.fillStyle = C.muted;
    ctx.font = fontOf(style, 11, 600);
    ctx.textAlign = "right";
    fillText(ctx, "New", x + w - 10, y + 20);
  }
}

/**
 * An agent no bot says it is: its person's face, faded, in a dashed ring, so the map never draws an agent as the
 * person whose grant it is on (Seyi, 2026-12-05: "I'm not an agent"; `faces/AgentIdentityFace.tsx` `UnboundFace`).
 */
function drawUnbound(ctx: Ctx, person: Who, x: number, y: number, scale: number, style: Style): void {
  ctx.save();
  ctx.globalAlpha = 0.6;
  drawFace(ctx, person, x, y, scale, style);
  ctx.restore();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.setLineDash([3, 2]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = style.palette.dim;
  circle(ctx, 0, 0, FACE_R + 2);
  ctx.stroke();
  ctx.restore();
}
