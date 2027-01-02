import type { ReactNode } from "react";
import type { Face } from "@context/sdk/folder";

export type { Face };
export function OwnerFace(props: { face: Face; size: number }): ReactNode;
export function TexFace(props: { size: number }): ReactNode;

/** Chat passes the parsed signature back to the host to match a bot. */
interface HelperSignature {
  readonly helper: string;
  readonly bot: string;
}
export function helperParts(from: string): HelperSignature | null;
export function helperOfBot(parts: HelperSignature | null, slug: string): boolean;

export function pickSquarePhoto(): Promise<
  | { readonly kind: "canceled" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "picked"; readonly bytes: ArrayBuffer; readonly contentType: string }
>;
