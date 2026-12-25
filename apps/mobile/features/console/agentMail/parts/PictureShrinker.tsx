/**
 * Makes big pictures smaller in the phone app, one at a time, in a page nobody sees: the app has no canvas, and the web
 * view and the file system are in every build (`native-deps.json` `core`), where a picture resizer is not.
 */

import { File, Paths } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { OnPhone } from "../data/attachments";
import { onWaiting, putBack, takeNext, type ToShrink } from "../data/smaller";
import { handOver, SHRINK_PAGE } from "./shrinkPage";

/** Past this the page has stopped, and the picture is said to be unreadable. */
export const SHRINK_MS = 30_000;

let made = 0;
function keep(base64: string, name: string): OnPhone | null {
  if (base64 === "") return null;
  const bytes = Uint8Array.from(atob(base64), (each) => each.charCodeAt(0));
  const file = new File(Paths.cache, `mail-picture-${Date.now()}-${(made += 1)}.jpg`);
  file.create({ overwrite: true });
  file.write(bytes);
  return { uri: file.uri, name, type: "image/jpeg", size: bytes.length };
}

export function PictureShrinker() {
  const [job, setJob] = useState<ToShrink | null>(null);
  const held = useRef<ToShrink | null>(null);
  const page = useRef<WebView>(null);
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
  const give = async () => {
    try {
      page.current?.injectJavaScript(handOver(file.type, await new File(file.uri).base64()));
    } catch {
      finish(job, null);
    }
  };
  const taken = (event: WebViewMessageEvent) => {
    try {
      finish(job, keep(event.nativeEvent.data, file.name));
    } catch {
      finish(job, null);
    }
  };
  return (
    <View style={styles.unseen} pointerEvents="none" aria-hidden>
      <WebView key={file.uri} ref={page} source={{ html: SHRINK_PAGE }} originWhitelist={["about:blank"]} onLoadEnd={() => void give()} onMessage={taken} onError={() => finish(job, null)} onContentProcessDidTerminate={() => finish(job, null)} onRenderProcessGone={() => finish(job, null)} />
    </View>
  );
}

const styles = StyleSheet.create({ unseen: { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" } });
