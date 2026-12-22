/**
 * The pictures a shared link can show, served at `/og/share-<name>.png`
 * (Dev, 2026-12-22, SUPA-284). The control plane names one
 * (`apps/convex/functions/lib/cardArt.ts` `shareCardName`), and only a name on
 * this list is ever put in a tag. No picture says anything but what kind of
 * thing the link opens, so its address carries no token, handle or title.
 */

import { ORIGIN } from "./meta";

export const SHARE_CARDS = [
  "folder",
  "form",
  "note-waving",
  "note-reading",
  "note-checklist",
  "note-coffee",
  "note-idea",
  "note-trip",
  "note-painting",
  "note-calendar",
  "note-money",
  "note-cooking",
] as const;

export type ShareCard = (typeof SHARE_CARDS)[number];

/** The picture the control plane named, or `null` for anything not on the list. */
export function shareCardOf(value: unknown): ShareCard | null {
  return SHARE_CARDS.find((card) => card === value) ?? null;
}

/** The picture's address, or `null` for a preview that is only its title. */
export function shareCardUrl(card: ShareCard | null | undefined): string | null {
  return card === null || card === undefined ? null : `${ORIGIN}/og/share-${card}.png`;
}

/** The picture a `/og/share-<name>.png` path asks for, or null when it names none. */
export function shareCardFrom(pathname: string): ShareCard | null {
  return SHARE_CARDS.find((card) => pathname === `/og/share-${card}.png`) ?? null;
}
