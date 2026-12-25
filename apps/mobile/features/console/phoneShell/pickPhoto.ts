import { Platform } from "react-native";
import { bytesFromBase64 } from "../files/imageBytes";

export interface PickedPhoto {
  bytes: ArrayBuffer;
  contentType: string;
}

const MENU_GONE_MS = 450;

/** One picture from the phone's library, or `null` when none was chosen. Loaded when somebody picks, as `pickSquarePhoto` is. */
export async function pickPhoto(): Promise<PickedPhoto | null> {
  // Pressed in a menu that is still closing, and an iPhone shows one thing over the app at a time.
  if (Platform.OS === "ios") await new Promise((done) => setTimeout(done, MENU_GONE_MS));
  const ImagePicker = await import("expo-image-picker");
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7, base64: true });
  const asset = result.canceled ? undefined : result.assets[0];
  if (asset === undefined || typeof asset.base64 !== "string") return null;
  return { bytes: bytesFromBase64(asset.base64), contentType: asset.mimeType ?? "image/jpeg" };
}
