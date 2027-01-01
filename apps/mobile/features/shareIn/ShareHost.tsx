import { useRouter } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { quickNoteInbox } from "../console/ConsoleBottomBar";
import { noteWriter } from "../console/files/noteWriter";
import { parentPath } from "../console/files/paths";
import { isUntitled } from "../console/files/untitled";
import { useNoteBarPresenceWhenAsked } from "../console/presence/noteBarPresence";
import type { ConsoleData } from "../console/types";
import { onShare, shareTaken, shareWaiting } from "./arrived";
import { fileBytes } from "./fileBytes";
import { saveShare } from "./save";
import { takeShared } from "./take";

interface PendingNote {
  previous: string | null;
  folder: string;
  text: string;
  finish(saved: boolean): void;
}

function writable(data: ConsoleData, id: string): boolean {
  return !data.loading && data.selectedContextId === id && data.files.contextId === id && data.files.canEdit &&
    data.contexts.some((c) => c.id === id && c.kind === "personal" && c.role === "owner");
}

const empty = (draft: string) => draft === "" || /^# [\r\n]*$/.test(draft);

/** Take one share at a time. The next can arrive while the first note is opening. */
export function ShareHost({ data }: { data: ConsoleData }) {
  const router = useRouter();
  const presenceNow = useNoteBarPresenceWhenAsked();
  const url = useSyncExternalStore(onShare, shareWaiting, shareWaiting);
  const [busy, setBusy] = useState(false);
  const latest = useRef<ConsoleData | null>(null);
  const pending = useRef<PendingNote | null>(null);
  const navigating = useRef<string | null>(null);
  const active = useRef<string | null>(null);

  useLayoutEffect(() => {
    latest.current = data;
  });
  useLayoutEffect(() => () => {
    latest.current = null;
    pending.current?.finish(false);
  }, []);

  useEffect(() => {
    const note = pending.current;
    if (!note || !active.current) return;
    if (!writable(data, active.current)) return note.finish(false);
    const { files } = data;
    const { path, draft } = files.editor;
    if (!path || path === note.previous || !isUntitled(path) || !path.endsWith(".md")) return;
    if (parentPath(path) !== note.folder || !empty(draft)) return;
    // The room can already have words even when the editor still shows the placeholder.
    const write = noteWriter(files, presenceNow() ?? undefined);
    if (write?.((current) => empty(current) ? { text: note.text } : "Already edited") === null) note.finish(true);
  });

  const own = data.contexts.find((c) => c.kind === "personal" && c.role === "owner");
  useEffect(() => {
    if (!url || busy || active.current || data.loading || !own || url !== shareWaiting()) return;
    if (data.selectedContextId !== own.id) {
      const target = `/console/${own.slug}` as const;
      const route = `${data.selectedContextId}:${target}`;
      if (navigating.current !== route) {
        navigating.current = route;
        router.navigate(target);
      }
      return;
    }
    navigating.current = null;
    if (!writable(data, own.id)) return;
    active.current = own.id;
    setBusy(true);
    shareTaken(url);

    // Recheck after native reads and each upload. The user may have switched workspaces.
    function destination() {
      const now = latest.current;
      if (!now || !active.current || !writable(now, active.current)) throw new Error("Workspace changed.");
      return now;
    }

    async function save(address: string) {
      const shared = await takeShared(address).catch(() => null);
      await saveShare(shared, {
        bytes: fileBytes,
        store: (image) => destination().files.storeImage(image),
        say: (words) => latest.current?.files.say(words),
        make: (text) => new Promise<boolean>((resolve) => {
          const now = destination();
          const folder = quickNoteInbox(now);
          const timer = setTimeout(() => finish(false), 15_000);
          function finish(saved: boolean) {
            clearTimeout(timer);
            pending.current = null;
            resolve(saved);
          }
          pending.current = { previous: now.files.editor.path, folder, text, finish };
          try {
            now.files.createUntitled(folder, "note");
          } catch {
            finish(false);
          }
        }),
      });
    }
    void save(url).finally(() => {
      active.current = null;
      setBusy(false);
    });
  }, [url, busy, data, own, router]);

  return null;
}
