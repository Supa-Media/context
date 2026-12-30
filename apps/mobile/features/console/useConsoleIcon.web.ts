import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import type { FileBrowser } from "./files/browser";
import { previewImageField } from "@context/shared/src/websitePreviewImage";
import { useCallback, useMemo } from "react";
import { useFocusEffect } from "expo-router";
import { customEmojiShortcode } from "@context/shared";
import { contextIconOf, contextPartOf } from "@context/shared/src/contextIcons.cjs";
import { headLink } from "../app/homeScreen";
import { lightColors } from "../design/tokens";
import { showFavicon } from "../site/siteFavicon";
import { useCustomEmoji } from "./emoji/context";
import { ICONS, PARTS } from "./files/contextIcons/drawings";
import { drawnStrokes, inkFor, jobStrokes } from "./files/jobIcons/geometry";
import { jobOfIcon, twinJobOfIcon } from "./files/jobIcons/marker";

// Draw locally. A private note's name, path and icon never go to a public
// picture endpoint. Use the same strokes and list weight as the file tree.
export function consoleIconPng(icon: string): string | null {
  const context = contextIconOf(icon);
  const part = contextPartOf(icon);
  const job = jobOfIcon(icon) ?? twinJobOfIcon(icon);
  const drawing = part ? PARTS[part] : context ? ICONS[context.name] : undefined;
  const strokes = job ? jobStrokes(job) : drawing
    ? drawnStrokes(part ? `part:${part}` : `icon:${context!.name}`, part ?? context!.name, drawing)
    : null;
  if (!strokes && icon.startsWith("context:")) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 180;
  const pen = canvas.getContext("2d");
  if (!pen) return null;
  pen.fillStyle = lightColors.ground;
  pen.fillRect(0, 0, 180, 180);
  if (strokes) {
    pen.translate(20, 20);
    pen.scale(1.4, 1.4);
    pen.strokeStyle = lightColors.accent;
    pen.lineCap = pen.lineJoin = "round";
    pen.lineWidth = inkFor(20).width;
    for (const stroke of strokes) pen.stroke(new Path2D(stroke.d));
  } else {
    pen.fillStyle = lightColors.text;
    pen.font = "128px system-ui";
    pen.textBaseline = "middle";
    pen.textAlign = "center";
    pen.fillText(icon, 90, 96, 160);
  }
  return canvas.toDataURL("image/png");
}

export function useConsoleIcon(icon: string | null, path: string | null, files: Pick<FileBrowser, "editor" | "loadImage">) {
  const host = useCustomEmoji();
  const { editor, loadImage } = files;
  // The image reader checks the stored note. Wait for the save, and never
  // borrow the last editor's text while opening a different note or folder.
  const saved = path && isNotePath(path) && editor.path === path && !editor.encrypted
    ? editor.baseline : "";
  const leaf = useMemo(() => saved?.startsWith("---") ? previewImageField(saved).favicon : undefined, [saved]);
  useFocusEffect(useCallback(() => {
    if ((!icon && !leaf) || typeof document === "undefined") return;
    let active = true;
    let restore: (() => void) | undefined;
    const apply = async () => {
      let href = leaf ? await loadImage(leaf).catch(() => null) : null;
      if (!active) return;
      if (!href?.startsWith("data:image/") && icon) {
        const name = customEmojiShortcode(icon);
        href = name === null ? consoleIconPng(icon) : (await host?.load(name)) ?? null;
      }
      if (!active || !href?.startsWith("data:image/")) return;
      const tab = showFavicon(document, href);
      const touch = headLink(document, "apple-touch-icon", href);
      restore = () => { touch(); tab(); };
    };
    void apply().catch(() => {}); // A missing emoji leaves the app icon in place.
    return () => { active = false; restore?.(); };
  }, [icon, host, leaf, loadImage, path]));
}
