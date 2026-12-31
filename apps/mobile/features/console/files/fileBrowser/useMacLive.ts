/**
 * A workspace kept on a Mac, live: the folders on screen and the open note are read again when something there changes.
 *
 * Its object holds none of the notes, so the socket every workspace opens (`objectTree.ts`) brings its owner a signal
 * and no listing (`apps/mcp/src/workspaceStore/macLive.js`), and this asks the Mac what is there now. Nobody else is
 * told when something changed, so they ask now and then while the app is on screen, as an owner does while there is no
 * signal. A note with words of this person's not saved yet is left alone: their save is what meets the newer version.
 */
import { useEffect, useMemo, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { macHeadKind } from "@context/shared/src/treeFrames.cjs";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { useSeen } from "../../../design/useSeen";
import { gatewayOriginFrom } from "../../../meetings/gateway";
import { MCP_ENDPOINT } from "../../placeholderData";
import { toFileError } from "../browser";
import { inTurns } from "../device/inTurns";
import type { EditorState } from "../editor";
import { openNoteHeld, openNoteReplaced } from "../openEdits";
import { opensAsDocument } from "../paths";
import type { FolderListing, OpenNote } from "../types";
import { openObjectTree } from "./objectTree";
import type { FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import { liveFolders } from "./useLiveTree";
import type { OfflineQueueValues } from "./useOfflineQueue";

/** The first change after a quiet moment is read at once. The ones close behind it are gathered into one look, and windows that heard them don't all ask at once. */
export const QUIET_MS = 1_000;
export const GATHER_MS = 300;
export const SPREAD_MS = 400;
/** How often to look with no signal to go by, and behind one, for what the Mac was changed by without the app. */
export const LOOK_MS = 20_000;
export const LOOK_BEHIND_MS = 60_000;
/** Folders asked for at once: the gateway holds sixteen waiting commands for a Mac, whoever asked. */
const AT_ONCE = 2;

type MacLiveDeps =
  & { options: Pick<FileBrowserOptions, "device" | "isOwner"> }
  & Pick<FileActionsValues, "listFiles" | "readNote" | "workspaceId" | "workspaceGenerationRef">
  & Pick<BrowserStateValues, "dispatch" | "editorRef" | "expanded" | "nextListingStamp" | "openRun" | "selectedPath">
  & Pick<ListingsValues, "landPage" | "onVanished">
  & Pick<OfflineQueueValues, "listings" | "offlineRef">;

const wait = () => GATHER_MS + Math.random() * SPREAD_MS;

/** Nothing of this person's is waiting in it, so a newer version may take its place. */
const settled = (editor: EditorState): boolean =>
  (editor.status === "clean" || editor.status === "saved") && editor.draft === editor.baseline &&
  !openNoteHeld();

export function useMacLive(deps: MacLiveDeps): void {
  const latest = useRef(deps);
  latest.current = deps;
  const { workspaceId, options, expanded, selectedPath, listings } = deps;
  const onMac = options.device === undefined ? null : workspaceId;
  const signalled = options.isOwner === true;
  const online = deps.offlineRef.current.reachability !== "offline";
  const seen = useSeen();
  const visible = useRef(seen);
  visible.current = seen;
  const mint = useConsoleGrant();
  const gatewayOrigin = gatewayOriginFrom(MCP_ENDPOINT);
  const served = useRef(false);

  const folders = useMemo(
    () => liveFolders(expanded, selectedPath, selectedPath !== null && (listings[selectedPath] !== undefined || !opensAsDocument(selectedPath))),
    [expanded, listings, selectedPath],
  );
  const onScreen = useRef(folders);
  onScreen.current = folders;

  const look = useRef<(kind: "note" | "tree") => void>(() => {});
  useEffect(() => {
    if (onMac === null) return;
    const epoch = latest.current.workspaceGenerationRef.current.epoch;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wanted: "note" | "tree" | null = null;
    let running = false;
    let looked = -Infinity;
    const current = () => live && latest.current.workspaceGenerationRef.current.epoch === epoch;

    // The open note last said to have left its name, so one that is gone is said to be once.
    let left: string | null = null;
    /** Moved or gone, by itself or with a folder above it: `useFollowMoves` finds out which, and keeps its tab meanwhile. */
    const leave = ({ path, etag }: EditorState) => {
      if (path === null || left === `${path}\n${etag}`) return;
      left = `${path}\n${etag}`;
      latest.current.onVanished([path]);
    };

    const readFolders = async () => {
      let answering = true;
      await inTurns(onScreen.current, AT_ONCE, async (folder) => {
        const before = latest.current.listings[folder];
        // One nobody has loaded yet is asked for by whatever opens it.
        if (!answering || !current() || before === undefined) return;
        const started = latest.current.nextListingStamp();
        try {
          const page = await latest.current.listFiles({ workspaceId: onMac, path: folder });
          if (!current() || JSON.stringify(page) === JSON.stringify(before)) return;
          // Said before the list is drawn without it, which would close its tab. One never saved is in no list yet.
          const open = latest.current.editorRef.current;
          const listed = (entries: FolderListing["entries"]) => entries.some((entry) => entry.path === open.path);
          if (open.etag !== null && listed(before.entries) && !listed(page.entries)) leave(open);
          latest.current.landPage(folder, page, started, true, false);
        } catch (error) {
          if (!current()) return;
          const { code } = toFileError(error);
          if (code === "FILE_NOT_FOUND") latest.current.landPage(folder, null, started, true, false);
          // The Mac is asleep or out of reach: what is drawn stays, and the rest would say the same.
          else answering = false;
        }
      });
    };

    const readOpenNote = async (kind: "note" | "tree") => {
      const { editorRef, openRun, readNote } = latest.current;
      const before = editorRef.current;
      const run = openRun.current;
      const { path } = before;
      // One never saved is nowhere else yet. One being typed in is looked for, in case it moved, and never replaced.
      if (path === null || before.etag === null) return;
      // One typed in together hears of new words in its room (`useNoteRoom`), and is only looked for here.
      const shared = before.collaborationEtag !== undefined;
      if (kind === "note" && (shared || !settled(before))) return;
      let note: OpenNote | null = null;
      try {
        note = await readNote({ workspaceId: onMac, path });
      } catch (error) {
        if (toFileError(error).code !== "FILE_NOT_FOUND") return;
      }
      const now = editorRef.current;
      // Anything opened, typed or saved since makes this answer the older one.
      if (!current() || openRun.current !== run || now.path !== path || (!shared && now.etag !== before.etag)) return;
      if (note === null || note.path !== path) {
        leave(before);
        return;
      }
      left = null;
      if (shared || !settled(now) || (note.etag === now.etag && note.readOnly === now.readOnly)) return;
      openNoteReplaced();
      latest.current.dispatch({ type: "reloaded", note });
    };

    const run = async () => {
      timer = null;
      const kind = wanted;
      wanted = null;
      running = true;
      try {
        // The note first: gone with its folder, it is said before the folder goes.
        if (kind !== null) await readOpenNote(kind);
        if (kind === "tree" && current()) await readFolders();
      } finally {
        running = false;
        looked = Date.now();
        if (live && wanted !== null) timer ??= setTimeout(() => void run(), wait());
      }
    };
    look.current = (kind) => {
      // Out of sight nothing is asked: coming back is a look of its own.
      if (!live || !visible.current) return;
      wanted = kind === "tree" || wanted === "tree" ? "tree" : "note";
      if (!running) timer ??= setTimeout(() => void run(), Date.now() - looked > QUIET_MS ? 0 : wait());
    };
    return () => {
      live = false;
      look.current = () => {};
      if (timer !== null) clearTimeout(timer);
    };
  }, [onMac]);

  useEffect(() => {
    if (onMac === null || !signalled || !online || gatewayOrigin === null) return;
    const socket = openObjectTree({
      gatewayOrigin,
      head: true,
      token: async (refresh) => (await mint({ workspaceId: onMac as Id<"workspaces"> }, refresh)).accessToken,
      onServed: (answers) => void (served.current = answers),
      onHead: (token) => look.current(macHeadKind(token)),
      onListing: () => {},
    });
    return () => {
      socket.close();
      served.current = false;
    };
  }, [onMac, signalled, online, gatewayOrigin, mint]);

  useEffect(() => {
    if (onMac === null || !seen) return;
    let timer: ReturnType<typeof setTimeout>;
    const again = () => {
      timer = setTimeout(() => {
        look.current("tree");
        again();
      }, served.current ? LOOK_BEHIND_MS : LOOK_MS);
    };
    // Back on screen: whatever changed meanwhile.
    look.current("tree");
    again();
    return () => clearTimeout(timer);
  }, [onMac, seen]);
}
