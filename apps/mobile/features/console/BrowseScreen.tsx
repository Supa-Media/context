/**
 * What a workspace's page draws once its address has been read: the open note with its live room, or the page that is
 * over it. The console's own route draws it for a note (`app/(app)/(workspace)/console/[slug]/index.tsx`), and the
 * layout for Agent Mail, whose address moves with every chat and must not draw the page again (`_layout.tsx`).
 */

import { View } from "react-native";
import { useRouter } from "expo-router";
import type { SetupAgent } from "../agentSetup/guides";
import { useMeetingSummary } from "../meetings/useMeetingSummary";
import { legacyDraftFor } from "./collaboration/legacyDraft";
import { isUnsaved } from "./files/editor";
import { roomPathOf } from "./files/noteEditor/trashed";
import { BrowsePane } from "./panes/BrowsePane";
import { useMeetingsOn } from "./plugins/meetingsOn";
import { useNoteRoom } from "./presence/useNoteRoom";
import { useConsoleIcon } from "./useConsoleIcon";
import { SETTINGS_HOME, type SettingsSectionKey } from "./settings/sections";
import { selectedContext, type ConsoleData } from "./types";
import { visibilityTierForRole } from "./visibility";

export function BrowseScreen({ data, slug, note, anchor }: {
  data: ConsoleData;
  slug: string | null;
  /** The note the address asked for, which may not be open yet. */
  note: string | null;
  /** The message in it to go to. */
  anchor: string | null;
}) {
  const router = useRouter();
  const viewedContext = selectedContext(data);
  // Wait for the file browser and address to agree before showing a private icon.
  const { files } = data;
  const selected = note && note === files.selectedPath && viewedContext?.slug === slug && files.contextId === viewedContext.id
    ? note : null;
  useConsoleIcon(selected ? files.iconOf(selected) : null, selected, files);

  /*
    Who else has this note open.

    Computed here rather than inside `BrowsePane` because the pane is also the
    landing page's demo console, where there is no account, no grant to mint and
    no gateway to reach. A hook that called a Convex action from inside that
    tree would be a live credential path on a marketing page; a prop that is
    simply absent there is the same rule `onOpenSettings` above follows — a
    capability the surface does not have is not passed, rather than passed and
    refused.
  */
  // A note on somebody's computer has a room once it is typed in together. Until then nothing about it leaves here.
  const onAComputer = viewedContext?.hosting === "local";
  const cloudContextId = onAComputer ? null : data.selectedContextId;
  const { editor } = data.files;
  // Durable collaboration is a protocol capability advertised by the
  // bucket's generation marker. Older/legacy notes, encrypted notes and
  // newly-created local notes keep the ordinary editor until a read returns
  // a verified c2 generation; a gateway 404 during rollout therefore cannot
  // turn the legacy writer into an unsafe raw fallback.
  const durable = editor.path?.endsWith(".md") === true && !editor.path.endsWith(".excalidraw.md") &&
    editor.encrypted !== true && editor.etag?.startsWith("c2.") === true;
  const { presence, drawingCollaboration } = useNoteRoom({
    workspaceId: onAComputer && durable && data.files.notesDoor !== undefined ? data.selectedContextId : cloudContextId,
    endpoint: data.endpoint,
    ...(onAComputer && data.files.notesDoor !== undefined ? { door: data.files.notesDoor } : {}),
    // None for a note in the trash: read-only, and its room is not joined (`roomPathOf`).
    notePath: roomPathOf(data.files),
    conflicted: data.files.editor.status === "conflict",
    unsaved: isUnsaved(data.files.editor),
    /*
      A function rather than a value: it is read once, by whichever client
      arrives to an empty room, and passing the draft itself would re-open the
      socket on every keystroke.
    */
    textForSeed: () => data.files.editor.draft,
    // The version that text is, so a note opened offline takes typing as a draft.
    etagForSeed: () => data.files.editor.etag,
    legacyDraft: () => legacyDraftFor(data.files.editor),
    /*
      An MCP client wrote this note while it was open. Presence has already
      merged that write into the shared document; what is left is the
      bookkeeping, so the next save is checked against the version the tool
      left rather than the one this editor opened.
    */
    onExternalWrite: data.files.onExternalWrite,
    /*
      And the other direction: a save made here, told to the room, because it
      goes through the control plane rather than the gateway and nothing else
      would announce it.
    */
    onSaved: data.files.onSaved,
    durable,
    canEdit: data.files.canEdit,
    scope: visibilityTierForRole(viewedContext?.role) === "private" ? "private" : "team",
    onCollaborationOwned: data.files.setCollaborationOwned,
    renamed: data.files.renamed,
    onCollaborationText: data.files.setCollaborationDraft,
    onCollaborationState: data.files.setCollaborationState,
  });

  /*
    A meeting's summary for the note on screen. Asked of the gateway here, next
    to `useNoteRoom`, because both need the console's grant and this route is
    never the landing page's demo. Visitors on the homepage have no gateway.
  */
  const meetingsOn = useMeetingsOn(data);
  const summary = useMeetingSummary({
    // With Meetings off a meeting's note is a file like any other, and nothing rewrites it.
    workspaceId: data.visitor === undefined && meetingsOn ? cloudContextId : null,
    endpoint: data.visitor === undefined ? data.endpoint : null,
    path: data.files.editor.path,
    text: presence?.collaboration?.text ?? data.files.editor.draft,
    canEdit: data.files.canEdit,
  });

  const openSettings =
    slug === null
      ? undefined
      : (section?: SettingsSectionKey) =>
          router.setParams({ settings: section ?? SETTINGS_HOME });

  /*
    The guided Claude/ChatGPT setup, drawn by the console layout from
    `?connect=` — `setParams` for `openSettings`' reason: the note stays open
    underneath and in the URL.
  */
  const connectAgent = (agent: SetupAgent) => router.setParams({ connect: agent });

  return (
    <View style={{ flex: 1 }}>
      <BrowsePane
        data={data}
        presence={presence}
        drawingCollaboration={drawingCollaboration}
        summary={summary}
        /*
          `setParams`, not a push of `settingsHref`: this route is already the
          context the gear belongs to, and building a fresh URL would drop the
          `?note=` beside it — closing the note as a side effect of opening
          settings, which is the defect the overlay exists to fix.
        */
        onOpenSettings={openSettings}
        /*
          What the URL has asked for. The pane pairs it with the browser's own
          `opening` to cover both halves of the gap before a linked note is on
          screen; narrowing it here to "and the browser has not reached it yet"
          was the first attempt and closed only the first half.
        */
        onNavigate={(href) => router.push(href)}
        onConnectAgent={connectAgent}
        pendingNote={note}
        anchor={anchor}
      />
    </View>
  );
}
