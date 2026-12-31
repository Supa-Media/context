/**
 * The live room for whatever is open, prose or canvas, as one call.
 *
 * `usePresence` is the socket; this is the wiring that decides which merge
 * strategy it runs and hands the canvas half to the drawing editor. It lives
 * here rather than in the route file for the reason the lint rule gives — a
 * route is a place, not a screen — but also because the two halves have to be
 * created in a fixed order: the channel exists before the socket, since the
 * socket takes its delivery functions as options and a channel built from the
 * presence it feeds would be a cycle.
 */

import { useEffect } from "react";
import { usePresence, type Presence } from "./usePresence";
import { useCollaboration } from "../collaboration/useCollaboration";
import type { NotesDoor } from "../files/device/notesDoor";
import type { CacheScope } from "../../offline/keys";
import { isDrawingPath } from "@context/drawings";
import {
  useDrawingChannel,
  useDrawingCollaboration,
  type DrawingCollaboration,
} from "../files/drawingCollaboration";

export function useNoteRoom(options: {
  workspaceId: string | null;
  endpoint: string | null;
  /** The way to the notes of a workspace kept on somebody's computer. */
  door?: NotesDoor;
  notePath: string | null;
  /** True while the open note is waiting on a conflict decision. */
  conflicted: boolean;
  /** True while the open note is not on the server yet (`isUnsaved`), so there is no room to join. */
  unsaved: boolean;
  /** The note as this device has it, for the one client that seeds the room. */
  textForSeed: () => string;
  /** The version `textForSeed` is, so typing can start before the first read (`offlineDraft.ts`). */
  etagForSeed?: () => string | null;
  legacyDraft?: () => { baseline: string; desired: string; baseEtag?: string | null } | undefined;
  /** A tool wrote the open note; move this editor onto the version it left. */
  onExternalWrite: (written: { path: string; etag: string | null }) => void;
  /** Listen for saves this console makes, so the room can be told. */
  onSaved: (handler: (written: { path: string; etag: string }) => void) => () => void;
  /** The durable prose controller owns note edits when present. */
  durable?: boolean;
  canEdit?: boolean;
  scope?: CacheScope;
  onCollaborationOwned?: (path: string, owned: boolean, take?: (text: string) => void) => void;
  /** The last rename this console started; see `useCollaboration`. */
  renamed?: { id: number; from: string; to: string } | null;
  onCollaborationText?: (text: string) => void;
  onCollaborationState?: (state: { text: string; etag: string | null; status: "offline" | "storing" | "local" | "syncing" | "saved" | "error" | "unavailable" | "revoked"; pending: number; unsynced?: "refused" | "revoked"; refusal?: string; recovery?: { baseline: string; desired: string; baseEtag?: string | null }; legacyAdopted?: { path: string; text: string; baseEtag: string } }) => void;
}): { presence: Presence; drawingCollaboration: DrawingCollaboration | undefined } {
  const channel = useDrawingChannel();
  const path = options.notePath;
  /*
    A drawing merges as elements, a note as text.

    Chosen from the path rather than from what happens to be mounted: the
    socket opens before the editor does, and a `.excalidraw.md` seeded into a
    shared text document would put a multi-megabyte compressed payload into the
    room's log to no purpose — and then merge two people's base64 character by
    character, which produces a payload that is neither person's drawing.
  */
  const drawing = isDrawingPath(path ?? "");

  const collaboration = useCollaboration({
    workspaceId: options.workspaceId,
    endpoint: options.endpoint,
    ...(options.door === undefined ? {} : { door: options.door }),
    path,
    scope: options.scope ?? "team",
    initialText: options.textForSeed,
    initialEtag: options.etagForSeed,
    legacyDraft: options.legacyDraft,
    editable: options.canEdit === true,
    enabled: options.durable === true && !drawing && !options.conflicted,
    onText: (text) => options.onCollaborationText?.(text),
    onState: (state) => {
      if (state.status === "loading") return;
      options.onCollaborationState?.({
        text: state.text,
        etag: state.etag,
        status: state.status,
        pending: state.pending,
        ...(state.unsynced === undefined ? {} : { unsynced: state.unsynced }),
        ...(state.refusal === undefined ? {} : { refusal: state.refusal }),
        ...(state.recovery === undefined ? {} : { recovery: state.recovery }),
        ...(state.legacyAdopted === undefined ? {} : { legacyAdopted: state.legacyAdopted }),
      });
    },
    onOwned: options.onCollaborationOwned,
    rename: options.renamed ?? null,
  });
  const presence = usePresence({
    workspaceId: options.workspaceId,
    endpoint: options.endpoint,
    notePath: path,
    /*
      Off for everything that is not a saved markdown note somebody is looking
      at: a draft with no name yet has no path to key a room on, a locked note
      is not being read, and a conflict is a decision the person owes before
      anybody else's caret is worth drawing over it.

      And a new note nobody has typed in is not on the server at all: the
      gateway answers its room as it answers any missing note, so joining it
      failed every time and said "Reconnecting" over an empty page for as long
      as it stayed empty (M10, SUPA-343). The first save gives it a version,
      and the room opens then. The path is still handed to `useCollaboration`
      above, which has to know this note was on screen before it was shared.
    */
    enabled:
      !options.conflicted &&
      !options.unsaved &&
      path !== null &&
      path.endsWith(".md") &&
      collaboration?.status !== "revoked" && collaboration?.status !== "unavailable",
    textForSeed: options.textForSeed,
    onExternalWrite: options.onExternalWrite,
    mode: drawing ? "drawing" : options.durable ? "presence" : "text",
    durable: options.durable === true && !drawing,
    documentId: collaboration?.documentId,
    shared: collaboration?.shared ?? null,
    subscribeLiveUpdates: collaboration?.subscribeLiveUpdates,
    onLiveUpdate: (documentId, update) => collaboration?.receiveLiveUpdate?.(documentId, update),
    onCommitted: (frame) => {
      if (collaboration?.etag !== frame.etag) collaboration?.repair();
    },
    onDrawing: channel.deliverElements,
    onPeerPointers: channel.deliverPeers,
    onDrawingCompact: channel.deliverCompactRequest,
  });
  /*
    Coming back live may mean edits were relayed while this client was away,
    so the durable copy is read once. Returning to the app is already answered
    by `useCollaboration`'s own listener; a second one here made every focus
    two overlapping reads.
  */
  useEffect(() => {
    if (presence.phase !== "live" || collaboration === undefined) return;
    collaboration.repair();
    // Keyed on the phase alone: the controller changes identity on every
    // state update, and a read per keystroke is the burst this avoids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presence.phase]);

  /*
    A save this console made, told to the room.

    The other direction from `onExternalWrite`, and the reason both exist: the
    bucket can move because a tool wrote it (the gateway tells the room) or
    because somebody here pressed save (nothing else would). Either way every
    member has to end up on the new version, or the next one elected to save
    writes against one they never saw.

    Only the note it is for: a save that lands after somebody opened a
    different note describes a bucket this room is not about.
  */
  /*
    Optional in practice, whatever the type says: the suites that mount this
    screen stand in for `data.files` with the fields they care about, and a
    stub without this one is a fixture rather than a bug. It must not take the
    console down, and a console with nobody else in it loses nothing by it.
  */
  const { onSaved } = options;
  const announceSaved = presence.announceSaved;
  useEffect(() => {
    if (typeof onSaved !== "function") return;
    return onSaved((written) => {
      if (written.path === path) announceSaved(written.etag);
    });
  }, [onSaved, announceSaved, path]);

  return {
    presence: {
      ...presence,
      shared: collaboration?.shared ?? presence.shared,
      settled: collaboration?.ready ?? presence.settled,
      canWrite: collaboration === undefined ? presence.canWrite : options.canEdit === true,
      collaboration,
    },
    drawingCollaboration: useDrawingCollaboration(channel, presence, drawing),
  };
}
