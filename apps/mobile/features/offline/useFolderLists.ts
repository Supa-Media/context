import { useWaitingLists } from "./changes/useWaitingLists";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAction, useConvex } from "convex/react";
import { useWriteNote } from "../console/files/useWriteNote";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { folderGateway } from "./folderGateway";
import { folderNotesUrl } from "./folderTransport";
import { noteReadUrl } from "../console/files/gatewayNoteRead";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { announceBucketWrite } from "../console/files/bucketWrites";
import { capabilitiesForRole } from "../console/capabilities";
import { serverFrontNotes, withinDepth } from "./serverLists";
import { folderListSource, type ListWriteBack } from "./folderListSource";
import { createFolderReadQueue, isReadCancelled, ReadCancelled, type FolderReadOptions } from "../console/files/folderReadQueue";
import { neededEtags } from "./mirrorHolds";
import { openSavedCopies } from "./savedCopies";
import { openStore } from "./store";
import { keepLogo, keptLogo } from "./keptLogos";
import { useReachability } from "./reachability";
import { deviceReads } from "./deviceQuery";
import { deviceFirst } from "./deviceFirst";
import { READ_TIMEOUT_MS, withTimeout } from "./useMirrorSync";
import { refusesOpen } from "../console/files/browser/errors";
import type { FolderListSource, ListNote } from "../console/files/listBlock/model";
import { visibilityTierForRole } from "../console/visibility";
import { projectsFolderNow } from "../console/files/jobIcons/jobFoldersNow";
import { workspaceBots } from "../console/files/folderPage/agents";
import { matchingAgents } from "../console/files/folderPage/useAgents";
import { useReadNote } from "../console/files/useReadNote";
import { useReadNoteImage } from "../console/files/useReadNoteImage";
import { useReadNotes } from "../console/files/useReadNotes";

/**
 * Where the console's folder lists read their notes: the server while there is
 * a connection (`folderNotes`, the tree's parsed front matter), and this
 * device's copy of the workspace only offline, at the clearance its role gives
 * — `useDeviceSearch`'s rule. A browser has no copy, so it always asks the
 * server. `undefined` for a role with no clearance, and the lists stay as
 * source.
 *
 * A list redraws after its own writes, after any announced bucket write, and
 * whenever the mirror commits a new listing or new bodies.
 *
 * An owner or editor can also change a listed note's status or owner from the
 * list: `setProperty` reads the current note through the gateway, changes that one line and
 * writes it back against the version read, then puts the note it wrote back
 * into this device's copy so the list — and the next reload — reads what was
 * saved. `folderListSource` carries the whole road; this hook only hands it
 * the readers and writer. A folder page may ask for the note to be created
 * (`create`), for a folder whose first property has nowhere to go yet.
 *
 * An owner is picked, never typed: `searchOwners` asks the control plane for
 * the workspace's people matching what was typed; agents are a short list of
 * names the workspace keeps in its notes, not its connected clients.
 */
/** How long a folder page waits on the gateway, with nothing behind it to ask instead. */
const FOLDER_PAGE_TIMEOUT_MS = 25_000;

/** The SUPA-528 off switch: on only when the person's live flags include `app.folder-read-queue`. */
const FOLDER_READ_QUEUE_FLAG = "app.folder-read-queue";

interface FlagWatch {
  localQueryResult?: () => unknown;
  onUpdate?: (listener: () => void) => () => void;
}

function useFolderReadQueueOn(client: unknown): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const watchable = client as { watchQuery?: (ref: unknown, args: Record<string, never>) => FlagWatch } | undefined;
    if (typeof watchable?.watchQuery !== "function") return;
    try {
      const watch = watchable.watchQuery(api.functions.featureFlags.myFlags, {});
      const read = () => {
        try {
          const flags = watch.localQueryResult?.();
          setOn(Array.isArray(flags) && flags.includes(FOLDER_READ_QUEUE_FLAG));
        } catch {
          setOn(false);
        }
      };
      read();
      const stop = watch.onUpdate?.(read);
      return () => stop?.();
    } catch {
      setOn(false);
    }
  }, [client]);
  return on;
}

export function useFolderLists(
  workspaceId: string | null | undefined,
  role: string | undefined,
): (FolderListSource & ListWriteBack) | undefined {
  const tier = visibilityTierForRole(role);
  const readNote = useReadNote({ background: true });
  const readNotes = useReadNotes();
  const readNoteImage = useReadNoteImage((args) => convex.action(api.functions.files.readNoteImage, args));
  const folderNotes = useAction(api.functions.folderNotes.folderNotes);
  // Read at load time, not render time, so going offline does not rebuild the source.
  const reachability = useReachability();
  const offline = useRef(reachability === "offline");
  useEffect(() => {
    offline.current = reachability === "offline";
  }, [reachability]);
  const writeNote = useWriteNote();
  // Read through a ref, so the source keeps one identity when the grant minter is rebuilt.
  const grant = useConsoleGrant();
  const mintGrant = useRef(grant);
  mintGrant.current = grant;
  const canEdit = capabilitiesForRole(role).canEdit;
  const convex = useConvex();
  const queueOn = useFolderReadQueueOn(convex);
  const lists = useMemo(() => {
    if (workspaceId == null || tier === "unknown") return undefined;
    const id = workspaceId as Id<"workspaces">;
    const queue = createFolderReadQueue({ enabled: queueOn });
    const gatewayToken = async (refresh: false | { rejected: string }) => (await mintGrant.current({ workspaceId: id }, refresh)).accessToken;
    const onPhone = deviceFirst();
    const readBatch = async (paths: string[]) =>
      (await withTimeout(readNotes({ workspaceId: id, paths, plain: true }), READ_TIMEOUT_MS)).results;
    const source = folderListSource({
      workspaceId,
      scope: tier,
      canEdit,
      openMirror: openSavedCopies,
      needed: (workspace) => neededEtags(openStore(), workspace),
      online: () => !offline.current,
      deviceFirst: onPhone,
      queue,
      io: {
        readNote: (path, signal) => {
          if (signal?.aborted === true) throw new ReadCancelled();
          return withTimeout(readNote({ workspaceId: id, path }), READ_TIMEOUT_MS);
        },
        // A page's description and its front notes, the gateway first too; the control plane for what it hands back.
        peekNote: async (path, signal) => {
          if (signal?.aborted === true) throw new ReadCancelled();
          const url = noteReadUrl(MCP_ENDPOINT, null);
          return url === null ? null : (await folderGateway()).peekNoteThroughGateway({
            url,
            token: gatewayToken,
            path,
            ...(signal === undefined ? {} : { signal }),
          });
        },
        frontNotes: async (folders, options) => {
          const url = folderNotesUrl(MCP_ENDPOINT);
          if (url === null) return null;
          const shared = options?.queue ?? queue;
          return (await folderGateway()).frontNotesThroughGateway({
            url,
            token: gatewayToken,
            folders,
            queue: shared,
            ...(options?.priority === undefined ? {} : { priority: options.priority }),
            ...(options?.epoch === undefined ? {} : { epoch: options.epoch }),
            ...(options?.signal === undefined ? {} : { signal: options.signal }),
          });
        },
        aboutNotes: async (folder, signal) => {
          if (signal?.aborted === true) throw new ReadCancelled();
          const url = folderNotesUrl(MCP_ENDPOINT);
          return url === null ? null : (await folderGateway()).aboutNotesThroughGateway({
            url,
            token: gatewayToken,
            folder,
            ...(signal === undefined ? {} : { signal }),
          });
        },
        // The gateway, read in the workspace's object (`gatewayFolderNotes.ts`). The control plane only for what the
        // gateway hands back, a workspace whose notes are not in its object yet, or where there is no grant to ask the
        // gateway with (a person's hourly grants ran out): a slow or failed gateway is never
        // asked again through the control plane, which reaches the same object (Dev2, 2026-12-16, @supa: a page that
        // timed out at 8 seconds asked it twice, through Convex the second time).
        folderNotes: async (folder, subfolders, cursor, depth, signal) => {
          const url = folderNotesUrl(MCP_ENDPOINT);
          const gateway = url === null ? null : await folderGateway();
          const answer =
            url === null || gateway === null
              ? ({ handedBack: true } as const)
              : await gateway.folderPageThroughGateway({
                  url,
                  token: gatewayToken,
                  folder,
                  subfolders,
                  cursor,
                  depth,
                  // A folder page's level listing carries its about words, so the page reads none by name.
                  words: depth !== undefined,
                  // The Projects page asks for the index's answer beside this (`loadProjects`); any other folder's sheets come whole.
                  indexed: depth !== undefined,
                  timeoutMs: FOLDER_PAGE_TIMEOUT_MS,
                  ...(signal === undefined ? {} : { signal }),
                });
          if (signal?.aborted === true) throw new ReadCancelled();
          if (answer === null) throw new Error("folder_notes_unavailable");
          if ("page" in answer) return answer.page;
          const whole = await withTimeout(
            folderNotes({ workspaceId: id, folder, subfolders, ...(cursor === undefined ? {} : { cursor }) }),
            READ_TIMEOUT_MS,
          );
          if (depth === undefined) return whole;
          // The control plane answers the whole subtree; the page draws only its own levels, as the gateway cuts them.
          return {
            ...whole,
            notes: whole.notes.filter((note) => withinDepth(folder, note.path, depth)),
            missing: whole.missing.filter((path) => withinDepth(folder, path, depth)),
          };
        },
        readNotes: readBatch,
        writeNote: async (path, text, expectedEtag, onlyCurrent, expectedNoteId) => {
          // No version is a create, which the server refuses over an existing note.
          const written = await writeNote({
            workspaceId: id,
            path,
            text,
            ...(expectedEtag === undefined ? {} : { expectedEtag }),
            ...(expectedEtag && onlyCurrent ? { onlyCurrent, expectedNoteId } : {}),
          });
          // The file browser's listing is told, as every write outside it does.
          announceBucketWrite({ workspaceId, path: written.path });
          return written;
        },
      },
    });
    // Any member reads the owner column, so any member may ask what old owner words name.
    const resolveOwners = (words: readonly string[]) =>
      convex.query(api.functions.owners.resolveOwners, { workspaceId: id, words: [...words] });
    // A bot's logo, named on its card: read through the card, which is its gate, as any picture in a note.
    // Kept on this device too, and drawn from there at once next time (`keptLogos.ts`); offline, the kept copy answers.
    const readPicture = async (notePath: string, leaf: string) => {
      if (offline.current) return keptLogo(tier, workspaceId, leaf);
      const src = await readNoteImage(id, notePath, leaf);
      if (src !== null) keepLogo(tier, workspaceId, leaf, src);
      return src;
    };
    const keptPicture = (leaf: string) => keptLogo(tier, workspaceId, leaf);
    // Every project the reader may see, wherever it sits: the Projects List's rows from outside its folder.
    const loadProjects = async () =>
      offline.current
        ? null
        : queue.run(
            `projects:${workspaceId}`,
            { priority: "page", epoch: source.changeEpoch?.() ?? 0 },
            (signal) => folderGateway().then((gateway) => gateway.projectNotesThroughGateway({
              mcpEndpoint: MCP_ENDPOINT,
              token: gatewayToken,
              signal,
            })),
          );
    const isOffline = () => offline.current;
    const queryNotes: NonNullable<FolderListSource["queryNotes"]> = async (input, signal) => {
      if (isOffline()) throw new Error("offline");
      if (signal?.aborted === true) throw new ReadCancelled();
      return (await folderGateway()).queryNotesThroughGateway({
        mcpEndpoint: MCP_ENDPOINT,
        token: gatewayToken,
        ...(signal === undefined ? {} : { signal }),
      }, input);
    };
    const queryOffer: NonNullable<FolderListSource["queryOffer"]> = async (input) => {
      if (isOffline()) throw new Error("offline");
      return (await folderGateway()).queryNotesThroughGateway({ mcpEndpoint: MCP_ENDPOINT, token: gatewayToken }, input);
    };
    const onDevice = onPhone ? deviceReads({ workspaceId, scope: tier, openMirror: openSavedCopies }) : undefined;
    const heldFronts = new Map<string, readonly ListNote[]>();
    // A note the server could not read just now is not a note that isn't there.
    const readWhole = async (paths: string[]) => {
      const results = await readBatch(paths);
      if (results.some((each) => each.outcome === "deferred" || (each.outcome === "error" && each.code === "STORAGE_UNSAFE"))) {
        throw new Error("front_notes_unfinished");
      }
      return results;
    };
    // The ordinary front reader can substitute a mirror after a refusal.
    // For Work the server half must propagate that refusal to the page cache.
    // The batch reader distinguishes a denial from a connection failure.
    const loadFront = (folders: readonly string[], options?: FolderReadOptions, onFailure?: (error: unknown) => void) => {
      if (!onDevice || isOffline() || !folders.includes(projectsFolderNow())) return source.loadFront!(folders, options);
      const key = JSON.stringify(folders);
      return queue.run(
        `work-front:${key}`,
        { ...options, epoch: options?.epoch ?? source.changeEpoch?.() ?? 0 },
        signal => serverFrontNotes({ readNotes: readWhole }, folders, signal).then(
          (notes) => {
            heldFronts.set(key, notes);
            return notes;
          },
          async (error: unknown) => {
            if (isReadCancelled(error)) throw error;
            if (refusesOpen(error)) {
              heldFronts.delete(key);
              // The queue may already have released its last waiter on cancellation.
              onFailure?.(error);
              throw error;
            }
            // Not reached, or not finished: the rows are still worth drawing, with the front notes last known.
            return heldFronts.get(key) ?? (await onDevice.loadFront(folders)) ?? [];
          },
        ),
      );
    };
    const reads = {
      ...source, loadFront, resolveOwners, readPicture, keptPicture, loadProjects, queryNotes, queryOffer, isOffline,
      ...(onDevice ? { onDevice } : {}),
    };
    if (!canEdit) return reads;
    return {
      ...reads,
      storePicture: async (picture: { bytes: ArrayBuffer; contentType: string }) => {
        try {
          return await convex.action(api.functions.files.storeNoteImage, { workspaceId: id, ...picture });
        } catch (failure) {
          return { error: (failure as { data?: { message?: string } })?.data?.message ?? "That picture didn't save. Try again." };
        }
      },
      // People from the server; agents are the workspace's own list, which a
      // folder page lays over these defaults, the workspace's bots
      // (`folderPage/agents.ts`).
      searchOwners: async (query: string, prefer: readonly string[]) => ({
        ...(await convex.query(api.functions.owners.searchOwners, { workspaceId: id, query, prefer: [...prefer] })),
        agents: matchingAgents(workspaceBots(), query),
      }),
      suggestOwner: async (path: string, prefer: readonly string[], agents?: readonly string[]) =>
        (
          await convex.action(api.functions.owners.suggestOwner, {
            workspaceId: id,
            path,
            prefer: [...prefer],
            agents: [...(agents ?? workspaceBots())],
          })
        )?.value ?? null,
    };
  }, [workspaceId, tier, canEdit, readNote, readNoteImage, readNotes, folderNotes, writeNote, convex, queueOn]);
  return useWaitingLists(lists, workspaceId, tier, reachability, readNote, writeNote);
}
