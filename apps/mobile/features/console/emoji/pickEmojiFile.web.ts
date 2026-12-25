import { chooseFiles } from "../../engine/chooseFiles";

/**
 * Choose a picture for an emoji, in a browser: the file exactly as it is on
 * disk, so an animated GIF stays animated. (The native picker re-encodes.)
 */

export async function pickEmojiFile(): Promise<{ fileName: string; bytes: ArrayBuffer } | null> {
  if (typeof document === "undefined") return null;
  const file = await new Promise<File | null>((resolve) => {
    chooseFiles({ accept: "image/png,image/jpeg,image/gif,image/webp" }, ([picked]) => resolve(picked!), () => resolve(null));
  });
  if (file === null) return null;
  return { fileName: file.name, bytes: await file.arrayBuffer() };
}
