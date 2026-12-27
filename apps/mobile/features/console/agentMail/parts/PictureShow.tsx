/** The pictures under it open in one viewer, in the order given, so its arrows go through all of them. */

import { createContext, useMemo, useState, type ReactNode } from "react";
import type { MessageRow } from "../data/types";
import { PictureView } from "./PictureView";
import { useShown } from "./shown";
import type { Kept, Shown } from "./usePicture";

/** What the pictures under a viewer share with it: `open` the one of that key, and those already read. */
export const Pictures = createContext<{ open: (key: string) => void; kept: Kept }>({ open: () => undefined, kept: new Map() });

export function PictureShow({ pictures, children }: { pictures: readonly Shown[]; children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const shared = useMemo(() => ({ open: (key: string) => setOpen(key), kept: new Map() as Kept }), []);
  // By its key: one that arrives, or older ones that load, never change which one is being looked at.
  const at = open === null ? -1 : pictures.findIndex((each) => each.key === open);
  return (
    <Pictures.Provider value={shared}>
      {children}
      {at < 0 ? null : <PictureView pictures={pictures} kept={shared.kept} at={at} onAt={(next) => setOpen(pictures[next]!.key)} onClose={() => setOpen(null)} />}
    </Pictures.Provider>
  );
}

const NONE: readonly MessageRow[] = [];

/** The same for a thread: every picture its messages carry. */
export function ThreadPictures({ rows, children }: { rows: readonly MessageRow[] | null | undefined; children: ReactNode }) {
  return <PictureShow pictures={useShown((rows ?? NONE).map((each) => each.text))}>{children}</PictureShow>;
}
