/** A picture's bytes, what draws them and its own size, read once for the message, the viewer and the ones beside it. */

import { useEffect, useState } from "react";
import { Image } from "react-native";
import type { Held } from "../data/attachments";
import { drawable } from "./drawable";
import type { Size } from "./zoom";

/** One picture somebody can open: `load` answers its bytes, or null when they did not come. */
export interface Shown {
  key: string;
  name: string;
  load: () => Promise<Held | null>;
}
export interface Read {
  held: Held;
  url: string;
  /** Its own, or null where it could not be read. */
  size: Size | null;
}

/** The last ones read, so stepping back to one draws it at once. They go with the thread or the draft they are in. */
export type Kept = Map<string, Read>;
const MOST_KEPT = 12;

/** A picture's own size. The web's load event no longer names its image by the time it is handed on. */
const sizeOf = (uri: string) => new Promise<Size | null>((done) => Image.getSize(uri, (width, height) => done(width > 0 && height > 0 ? { width, height } : null), () => done(null)));

export async function readPicture({ key, load }: Shown, kept: Kept): Promise<Read | null> {
  const had = kept.get(key);
  if (had !== undefined) return had;
  const held = await load().catch(() => null);
  const url = held === null ? null : await drawable(held).catch(() => null);
  if (held === null || url === null) return null;
  const read = { held, url, size: await sizeOf(url) };
  kept.set(key, read);
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
  return read;
}

export function usePicture(shown: Shown, kept: Kept): { read: Read | null; failed: boolean; retry: () => void } {
  const [state, setState] = useState<{ key: string; read: Read | null; failed: boolean }>(() => ({ key: shown.key, read: kept.get(shown.key) ?? null, failed: false }));
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let here = true;
    void readPicture(shown, kept).then((read) => here && setState({ key: shown.key, read, failed: read === null }));
    return () => {
      here = false;
    };
    // What a key loads does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.key, asked]);
  const mine = state.key === shown.key ? state : { read: kept.get(shown.key) ?? null, failed: false };
  return {
    read: mine.read,
    failed: mine.failed,
    retry: () => {
      setState({ key: shown.key, read: null, failed: false });
      setAsked(asked + 1);
    },
  };
}
