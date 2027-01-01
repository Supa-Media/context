/** Choosing files for a message, in a browser: its own picker, which offers photos, the camera and files on a phone. */

import { chooseFiles } from "../../../../engine/chooseFiles";
import { PICK, type Picked } from "../data/attachments";

/** Whether this surface can pick a file. */
export const CAN_PICK = typeof document !== "undefined";

export type PickSource = "photos" | "files";
/** What the attach key asks first. The browser's picker asks for itself. */
export const PICK_FROM: readonly { id: PickSource; label: string }[] = [];

export function pickFiles(_from: PickSource, _room: number, onPicked: (files: Picked[]) => void, _onFailed: () => void): void {
  chooseFiles({ accept: PICK, multiple: true }, onPicked);
}
