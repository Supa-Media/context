import { defaultFace } from "../../faces/defaultFace";
import type { ShownFace } from "../../faces/faceStore";
import { agentShown, botTileSrc } from "../../faces/botIdentity";
import { EYE_WHITE } from "../../faces/botCharacter";
import type { FaceFor, Who } from "./engine/draw/primitives";

/** A person's chosen face by name: `faceStore`'s on the web, the host's copy inside the phone's web view. */
export type FaceLookup = (name: string) => ShownFace | undefined;

/**
 * People's faces as canvas images, for the map engine's `faceFor`: the photo
 * or emoji they chose (`faceStore`), else the brush drawing and ground their
 * handle hashes to (`defaultFace`), the same face `PersonFace` draws.
 *
 * A bot (an agent `drawFace` names by its bot) is the logo the bot directory
 * holds for it (`faces/botIdentity.ts`), a data URI, so the web view needs no
 * network for it either; with none, its own character (`faces/botCharacter.ts`).
 *
 * Images load asynchronously; until one has, the engine draws a silhouette,
 * and `onReady` asks for a redraw once it lands. Browser-only (it makes DOM
 * images and canvases): the web wrapper, and the map inside the phone app's
 * web view. A photo that will not load falls back to the default face.
 */
export function createFaceImages(onReady: () => void, lookup: FaceLookup, size = 64): FaceFor & { clear(): void } {
  const cache = new Map<string, HTMLCanvasElement | null>();

  const compose = (key: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    draw(ctx);
    cache.set(key, canvas);
    onReady();
  };

  const load = (key: string, src: string, ground: string | null, fallback?: () => void, scale = 1) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () =>
      compose(key, (ctx) => {
        if (ground) {
          ctx.fillStyle = ground;
          ctx.fillRect(0, 0, size, size);
        }
        // Cover the square, like `object-fit: cover`.
        const k = Math.max(size / img.naturalWidth, size / img.naturalHeight) * scale;
        const w = img.naturalWidth * k;
        const h = img.naturalHeight * k;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      });
    img.onerror = () => (fallback ? fallback() : cache.set(key, null));
    img.src = src;
  };

  const fn = ((who: Who) => {
    if (who.kind !== "person") {
      const shown = agentShown(who.name, who.bot);
      // Only a picture already read into a data URI (`useBotDirectory`): the map never fetches a bot's logo itself.
      // One on a person's grant that no bot says it is stays unbound, as the panel beside the map draws it.
      if (shown.kind === "unbound") return null;
      const bot = shown.bot;
      // No logo: its own character, small enough to sit inside the tile, never a grey tile or a letter.
      if (bot.src === null || !bot.src.startsWith("data:image/")) {
        const drawn = botTileSrc(bot.name);
        const stand = `bot-mark:${drawn}`;
        if (cache.has(stand)) return cache.get(stand) ?? null;
        cache.set(stand, null);
        load(stand, drawn, EYE_WHITE, undefined, 0.8);
        return null;
      }
      const key = `bot:${bot.src}`;
      if (cache.has(key)) return cache.get(key) ?? null;
      cache.set(key, null);
      load(key, bot.src, null);
      return null;
    }
    const key = who.name;
    if (cache.has(key)) return cache.get(key) ?? null;
    cache.set(key, null);
    const face = lookup(who.name);
    const standIn = () => {
      const fallback = defaultFace(who.name);
      load(key, fallback.logo, fallback.ground);
    };
    if (face?.kind === "photo") {
      load(key, face.uri, null, standIn);
    } else if (face?.kind === "emoji") {
      compose(key, (ctx) => {
        ctx.font = `${size * 0.62}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(face.emoji, size / 2, size / 2 + size * 0.04);
      });
    } else {
      standIn();
    }
    return null;
  }) as FaceFor & { clear(): void };
  fn.clear = () => cache.clear();
  return fn;
}
