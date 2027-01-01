/** A picture out of Agent Mail, in a browser: onto the clipboard, or into the downloads. */

import { saveBlob } from "../../../../tex/chat/appChatFiles";
import { onPhone, type Held } from "../data/attachments";

export const KEEP = "Download";
export const NOT_KEPT = "Didn’t download";

/** A browser's clipboard takes PNG only, so any other kind is drawn again as one. */
async function asPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const picture = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext("2d")!.drawImage(picture, 0, 0);
  return await new Promise((done, failed) => canvas.toBlob((png) => (png === null ? failed(new Error("picture did not draw")) : done(png)), "image/png"));
}

export const canCopy = () => typeof ClipboardItem !== "undefined" && navigator.clipboard?.write !== undefined;

export async function copyPicture(held: Held): Promise<boolean> {
  if (onPhone(held) || !canCopy()) return false;
  try {
    // Handed over as a promise: Safari takes it only within the press itself.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(held) })]);
    return true;
  } catch {
    return false;
  }
}

export const keepPicture = async (held: Held, name: string): Promise<boolean> => !onPhone(held) && saveBlob(held, name);
