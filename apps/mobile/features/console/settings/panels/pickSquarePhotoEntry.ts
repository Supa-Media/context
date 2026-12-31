import type { PickedPhoto } from "./pickSquarePhoto";

// Settings, the workspace wizard and folder panels share this action.
// Only load the image decoder and picker when someone asks for a photo.
export async function pickSquarePhoto(): Promise<PickedPhoto> {
  const picker: typeof import("./pickSquarePhoto") = process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? await import("./pickSquarePhoto")
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./pickSquarePhoto");
  return picker.pickSquarePhoto();
}
