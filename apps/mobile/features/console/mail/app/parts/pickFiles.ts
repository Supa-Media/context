/**
 * Choosing files for a message in the phone app: the system's photo picker or its file picker, whichever the attach
 * key's menu was asked for. Neither needs a permission: the person hands over only what they choose. Both modules are
 * in every build (`native-deps.json` `core`), and are loaded when somebody attaches, not when mail opens.
 */

import type { UIImagePickerPreferredAssetRepresentationMode } from "expo-image-picker";
import { PICK_TYPES, type OnPhone, type Picked } from "../data/attachments";

export const CAN_PICK = true;

export type PickSource = "photos" | "files";
export const PICK_FROM: readonly { id: PickSource; label: string }[] = [
  { id: "photos", label: "Photos" },
  { id: "files", label: "Files" },
];

/** iOS shows nothing over a menu that is still closing, and never says so: the picker waits for it to be gone. */
export const MENU_GONE_MS = 500;

/** Photos come as JPEG at this quality, so most go as they are. */
const QUALITY = 0.7;
/** An iPhone keeps HEIC, which no browser draws, and hands that over unless asked for this. */
const AS_JPEG = "compatible" as UIImagePickerPreferredAssetRepresentationMode.Compatible;

/** The system's pickers. Replaced by tests, which can't load a module late. */
export const PICKERS = {
  photos: async () => (await import("expo-image-picker")).launchImageLibraryAsync,
  files: async () => (await import("expo-document-picker")).getDocumentAsync,
};

async function photos(room: number): Promise<OnPhone[]> {
  const choose = await PICKERS.photos();
  const result = await choose({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: room, orderedSelection: true, quality: QUALITY, preferredAssetRepresentationMode: AS_JPEG });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({ uri: asset.uri, name: asset.fileName ?? "", type: asset.mimeType ?? "image/jpeg", size: asset.fileSize ?? 0 }));
}

async function documents(): Promise<OnPhone[]> {
  const choose = await PICKERS.files();
  const result = await choose({ type: [...PICK_TYPES], multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({ uri: asset.uri, name: asset.name, type: asset.mimeType ?? "", size: asset.size ?? 0 }));
}

export function pickFiles(from: PickSource, room: number, onPicked: (files: Picked[]) => void, onFailed: () => void): void {
  setTimeout(() => {
    // Zero would mean "as many as you like" to the photo picker; one too many is answered in words.
    void (from === "photos" ? photos(Math.max(1, room)) : documents()).then((picked) => {
      if (picked.length > 0) onPicked(picked);
    }, onFailed);
  }, MENU_GONE_MS);
}
