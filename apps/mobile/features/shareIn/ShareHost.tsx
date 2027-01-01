import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { type Href, useGlobalSearchParams, usePathname, useRouter } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { quickNoteInbox } from "../console/ConsoleBottomBar";
import { noteWriter } from "../console/files/noteWriter";
import { parentPath } from "../console/files/paths";
import { isUntitled } from "../console/files/untitled";
import { browseHref, routeForPath } from "../console/nav";
import { useNoteBarPresenceWhenAsked } from "../console/presence/noteBarPresence";
import type { ConsoleData } from "../console/types";
import { useCleanUrls } from "../urls/cleanUrls";
import { onShare, shareTaken, shareWaiting } from "./arrived";
import { saveShare, type ShareDoor } from "./save";

interface PendingNote {
  previous: string | null;
  folder: string;
  text: string;
  /** The new note, once it is the one open. */
  opened?: string;
  finish(saved: boolean): void;
}

function writable(data: ConsoleData, id: string): boolean {
  return !data.loading && data.selectedContextId === id && data.files.contextId === id && data.files.canEdit &&
    data.contexts.some((c) => c.id === id && c.kind === "personal" && c.role === "owner");
}

const empty = (draft: string) => draft === "" || /^# [\r\n]*$/.test(draft);

/** What the address says: still on its way somewhere, in this workspace, or anywhere else. */
function useAddress(slug: string | undefined) {
  const pathname = usePathname();
  const cleanUrls = useCleanUrls();
  const { note } = useGlobalSearchParams<{ note?: string | string[] }>();
  const route = routeForPath(pathname, { cleanUrls });
  // `/console` and a cold start go on to the last place by themselves. A move made now would race that one.
  if (route.kind === "landing") return { pathname, at: "landing" as const };
  const own = route.kind === "context" && route.slug === slug?.toLowerCase();
  return { pathname, at: !own ? ("elsewhere" as const) : note !== undefined ? ("note" as const) : ("root" as const) };
}

/**
 * Whether the move to `/console` that came with this share is over. `+native-intent.ts` says a share arrived a moment
 * before the router moves, and that move then goes on to the last place: started any sooner, the new note is closed by
 * it. The timer is for a share whose landing was over before this was mounted, as after signing in.
 */
function useLanded(url: string | null, landing: boolean): boolean {
  const [landed, setLanded] = useState<string | null>(null);
  useEffect(() => {
    if (url === null || landing) return setLanded(url);
    const timer = setTimeout(() => setLanded(url), 1_500);
    return () => clearTimeout(timer);
  }, [url, landing]);
  return !landing && url !== null && landed === url;
}

/** Take one share at a time. The next can arrive while the first note is opening. */
function ShareTaker({ data }: { data: ConsoleData }) {
  const router = useRouter();
  const presenceNow = useNoteBarPresenceWhenAsked();
  const url = useSyncExternalStore(onShare, shareWaiting, shareWaiting);
  const [busy, setBusy] = useState(false);
  const latest = useRef<ConsoleData | null>(null);
  const pending = useRef<PendingNote | null>(null);
  const navigating = useRef<string | null>(null);
  const leaving = useRef<string | null>(null);
  const [, look] = useState(0);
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
    if (!path || path === note.previous || !isUntitled(path) || !isNotePath(path)) return;
    if (parentPath(path) !== note.folder || !empty(draft)) return;
    // One more draw before writing: until then `presenceNow` can still be the room of the note just left.
    if (note.opened !== path) {
      note.opened = path;
      look((n) => n + 1);
      return;
    }
    // The room can already have words even when the editor still shows the placeholder.
    const write = noteWriter(files, presenceNow() ?? undefined);
    if (write?.((current) => empty(current) ? { text: note.text } : "Already edited") === null) note.finish(true);
  });

  const own = data.contexts.find((c) => c.kind === "personal" && c.role === "owner");
  const { pathname, at } = useAddress(own?.slug);
  const landed = useLanded(url, at === "landing");
  useEffect(() => {
    if (!url || busy || active.current || data.loading || !own || url !== shareWaiting()) return;
    if (at === "landing") leaving.current = null;
    if (!landed) return;
    if (at === "elsewhere") {
      // Once from each page: a move the page refused isn't pressed again.
      if (navigating.current !== pathname) {
        navigating.current = pathname;
        router.navigate(browseHref(own.slug) as Href);
      }
      return;
    }
    navigating.current = null;
    if (!writable(data, own.id)) return;
    /*
      No note is open while the files go up. An upload belongs to the note it began in, so one that is encrypted, or
      that changes half way, would refuse the picture, and the share extension's copy is gone by then.
    */
    const { files } = data;
    const open = files.selectedPath ?? files.editor.path;
    if (open !== null) {
      // Asked again only when something about the note changed, such as its conflict being settled.
      const asked = `${open} ${files.editor.status}`;
      if (leaving.current !== asked) {
        leaving.current = asked;
        if (!files.deselect()) files.say("What you shared is waiting. Finish with the open note first.");
      }
      return;
    }
    // The address names a note that hasn't opened yet, or one that has just closed.
    if (at === "note") return;
    leaving.current = null;
    active.current = own.id;
    setBusy(true);
    shareTaken(url);

    // Recheck after native reads and each upload. The user may have switched workspaces.
    function destination() {
      const now = latest.current;
      if (!now || !active.current || !writable(now, active.current)) throw new Error("Workspace changed.");
      return now;
    }

    /** A note opened by hand during the upload refuses the picture once. It is already kept, so asking again is quick. */
    const storeUnder: ShareDoor["store"] = async (image) => {
      for (let again = 0; ; again += 1) {
        const before = destination().files.selectedPath;
        const stored = await destination().files.storeImage(image);
        if ("target" in stored || again === 2 || destination().files.selectedPath === before) return stored;
      }
    };

    async function save(address: string) {
      // The phone's own modules, loaded only when something was shared.
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above.
      const { takeShared }: typeof import("./take") = require("./take");
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above.
      const { dropCopy, fileBytes }: typeof import("./fileBytes") = require("./fileBytes");
      const shared = await takeShared(address).catch(() => null);
      await saveShare(shared, {
        bytes: fileBytes,
        drop: dropCopy,
        store: storeUnder,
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
  }, [url, busy, data, own, router, at, pathname, landed]);

  return null;
}

/** Nothing, until the first share of this run: everywhere else the console draws as if this weren't here. */
export function ShareHost({ data }: { data: ConsoleData }) {
  const waiting = useSyncExternalStore(onShare, shareWaiting, shareWaiting) !== null;
  const [started, setStarted] = useState(waiting);
  if (waiting && !started) setStarted(true);
  return started ? <ShareTaker data={data} /> : null;
}
