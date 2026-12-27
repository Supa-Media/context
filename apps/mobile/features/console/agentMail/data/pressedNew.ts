/**
 * New message pressed while Mail's code is still on its way (`../MailFrame.tsx`): kept for the page, which opens on it
 * when it arrives, so the key is never a press that does nothing.
 */

import { useEffect } from "react";

export type NewKind = "message" | "group";

let pressed: NewKind | null = null;

export function keepNewPress(kind: NewKind | null): void {
  pressed = kind;
}

/** The press the page was waited for with, once. */
export function takeNewPress(): NewKind | null {
  const kind = pressed;
  pressed = null;
  return kind;
}

/** Opens the page on the press it was waited for with, once, as it arrives. */
export function useKeptNewPress(open: (kind: NewKind) => void): void {
  useEffect(() => {
    const kind = takeNewPress();
    if (kind !== null) open(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only as the page arrives.
  }, []);
}
