/** Files and pictures chosen or shared on a phone. */
import type { ReactNode } from "react";

export interface OnPhone {
  uri: string;
  name: string;
  type: string;
  /** In bytes, or 0 where the picker did not say. */
  size: number;
}
export function choosePhotos(room: number): Promise<OnPhone[]>;
export function chooseDocuments(types: readonly string[]): Promise<OnPhone[]>;
export function sharePicture(picture: { uri: string; type: string } | { name: string; base64: string; type: string }): Promise<void>;

/** The hidden page runs Mail's script once loaded and can save the result as a temporary JPEG. */
export function PicturePage(props: {
  uri: string;
  html: string;
  script: (base64: string) => string;
  onMessage: (data: string, save: (bytes: Uint8Array) => string) => void;
  onError: () => void;
}): ReactNode;
