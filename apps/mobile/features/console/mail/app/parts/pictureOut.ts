/** A picture out of Agent Mail, in the phone app: the system's own sheet, which saves it, copies it or sends it on. */

import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { onPhone, type Held } from "../data/attachments";
import { drawable } from "./drawable";

export const KEEP = "Share";
export const NOT_KEPT = "Didn’t open";

/** The sheet has Copy, so there is no key for it here. */
export const canCopy = () => false;
export const copyPicture = async (_held: Held): Promise<boolean> => false;

export async function keepPicture(held: Held, name: string): Promise<boolean> {
  try {
    if (onPhone(held)) await Sharing.shareAsync(held.uri, { mimeType: held.type });
    else {
      // The sheet takes a file. This one is the app's own copy, written over by the next.
      const file = new File(Paths.cache, name.replace(/[^\p{L}\p{N}. _-]/gu, "") || "Picture");
      const url = await drawable(held);
      file.create({ overwrite: true });
      file.write(url.slice(url.indexOf(",") + 1), { encoding: "base64" });
      await Sharing.shareAsync(file.uri, { mimeType: held.type });
    }
    return true;
  } catch {
    return false;
  }
}
