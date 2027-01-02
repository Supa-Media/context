/** The states Mail shows for a permission prompt. */
export type ApprovalCardState = "pending" | "busy" | "approved" | "declined" | "gone";

/** File saving and the picture limits shared by the phone and browser. */
export function saveBlob(blob: Blob, name: string): boolean;
export const MAX_PICTURE_BYTES: number;
export const SHRINK_LONG_SIDE: number;
export const SHRINK_GROUND: string;
export const SHRINK_ATTEMPTS: readonly { readonly scale: number; readonly quality: number }[];
