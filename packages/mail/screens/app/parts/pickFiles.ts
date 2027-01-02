/**
 * Choosing files for a message in the phone app: the system's photo picker or its file picker, whichever the attach
 * key's menu was asked for. Neither needs a permission: the person hands over only what they choose. Both modules are
 * in every build (`native-deps.json` `core`), and are loaded when somebody attaches, not when mail opens.
 */

import { chooseDocuments, choosePhotos } from "@context/mail/host/pictures";
import { PICK_TYPES, type Picked } from "../data/attachments";

export const CAN_PICK = true;

export type PickSource = "photos" | "files";
export const PICK_FROM: readonly { id: PickSource; label: string }[] = [
  { id: "photos", label: "Photos" },
  { id: "files", label: "Files" },
];

/** iOS shows nothing over a menu that is still closing, and never says so: the picker waits for it to be gone. */
export const MENU_GONE_MS = 500;

export function pickFiles(from: PickSource, room: number, onPicked: (files: Picked[]) => void, onFailed: () => void): void {
  setTimeout(() => {
    // Zero would mean "as many as you like" to the photo picker; one too many is answered in words.
    void (from === "photos" ? choosePhotos(Math.max(1, room)) : chooseDocuments(PICK_TYPES)).then((picked) => {
      if (picked.length > 0) onPicked(picked);
    }, onFailed);
  }, MENU_GONE_MS);
}
