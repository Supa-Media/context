/**
 * Makes big pictures smaller in the phone app, one at a time, in a page nobody sees: the app has no canvas, and the web
 * view and the file system are in every build (`native-deps.json` `core`), where a picture resizer is not.
 */

import { PicturePage } from "@context/mail/host/pictures";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { OnPhone } from "../data/attachments";
import { onWaiting, putBack, takeNext, type ToShrink } from "../data/smaller";
import { handOver, SHRINK_PAGE } from "./shrinkPage";

/** Past this the page has stopped, and the picture is said to be unreadable. */
export const SHRINK_MS = 30_000;

function keep(base64: string, name: string, save: (bytes: Uint8Array) => string): OnPhone | null {
  if (base64 === "") return null;
  const bytes = Uint8Array.from(atob(base64), (each) => each.charCodeAt(0));
  return { uri: save(bytes), name, type: "image/jpeg", size: bytes.length };
}

export function PictureShrinker() {
  const [job, setJob] = useState<ToShrink | null>(null);
  const held = useRef<ToShrink | null>(null);
  const next = useCallback(() => {
    if (held.current === null) setJob((held.current = takeNext()));
  }, []);
  const finish = useCallback(
    (of: ToShrink, smaller: OnPhone | null) => {
      // A late answer, after it was given up on.
      if (held.current !== of) return;
      held.current = null;
      setJob(null);
      of.done(smaller);
      next();
    },
    [next],
  );
  useEffect(() => {
    const quiet = onWaiting(next);
    next();
    return () => {
      quiet();
      const left = held.current;
      held.current = null;
      if (left !== null) putBack(left);
    };
  }, [next]);
  useEffect(() => {
    if (job === null) return;
    const late = setTimeout(() => finish(job, null), SHRINK_MS);
    return () => clearTimeout(late);
  }, [job, finish]);
  if (job === null) return null;
  const { file } = job;
  const taken = (data: string, save: (bytes: Uint8Array) => string) => {
    try {
      finish(job, keep(data, file.name, save));
    } catch {
      finish(job, null);
    }
  };
  return (
    <View style={styles.unseen} pointerEvents="none" aria-hidden>
      <PicturePage key={file.uri} uri={file.uri} html={SHRINK_PAGE} script={(base64) => handOver(file.type, base64)} onMessage={taken} onError={() => finish(job, null)} />
    </View>
  );
}

const styles = StyleSheet.create({ unseen: { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" } });
