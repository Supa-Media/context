/** A picture out of Agent Mail, in the phone app: the system's own sheet, which saves it, copies it or sends it on. */

import { sharePicture } from "@context/mail/host/pictures";
import { onPhone, type Held } from "../data/attachments";
import { drawable } from "./drawable";

export const KEEP = "Share";
export const NOT_KEPT = "Didn’t open";

/** The sheet has Copy, so there is no key for it here. */
export const canCopy = () => false;
export const copyPicture = async (_held: Held): Promise<boolean> => false;

export async function keepPicture(held: Held, name: string): Promise<boolean> {
  try {
    if (onPhone(held)) await sharePicture(held);
    else {
      const url = await drawable(held);
      await sharePicture({ name, type: held.type, base64: url.slice(url.indexOf(",") + 1) });
    }
    return true;
  } catch {
    return false;
  }
}
