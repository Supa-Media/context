import { loggedRouter, navLog } from "../../../../features/urls/navLog";
import { useEffect } from "react";
import { Platform, View } from "react-native";
import { commentFromQuery, wantThreadIn } from "../../../../features/console/files/comments/wantedThread";
import { useLocalSearchParams, usePathname, useRouter } from "expo-router";
import { useNoteRoom } from "../../../../features/console/presence/useNoteRoom";
import { roomPathOf } from "../../../../features/console/files/noteEditor/trashed";
import { useConsoleData } from "../../../../features/console/ConsoleDataContext";
import {
  anchorFromQuery,
  contextIdForSlug,
  noteFromPathSegments,
  noteFromQuery,
  noteHref,
} from "../../../../features/console/nav";
import {
  resolveCleanNotePath,
  useCleanPathIndex,
  useCleanUrls,
} from "../../../../features/urls/cleanUrls";
import {
  SETTINGS_HOME,
  type SettingsSectionKey,
} from "../../../../features/console/settings/sections";
import { placeFor } from "../../../../features/console/lastPlace";
import { useContextSlug } from "../../../../features/console/useContextSlug";
import { useRememberPlace } from "../../../../features/console/useLastPlace";
import { useNoteAddress } from "../../../../features/console/useNoteAddress";
import { useNoteUrl } from "../../../../features/console/useNoteUrl";
import { BrowsePane } from "../../../../features/console/panes/BrowsePane";
import { SetupWidgetHost } from "../../../../features/console/setupWidget/SetupWidgetHost";
import type { SetupAgent } from "../../../../features/agentSetup/guides";
import { selectedContext } from "../../../../features/console/types";
import { visibilityTierForRole } from "../../../../features/console/visibility";
import { legacyDraftFor } from "../../../../features/console/collaboration/legacyDraft";
import { useMeetingSummary } from "../../../../features/meetings/useMeetingSummary";

/**
 * `/console/@:slug` — a context's default view, opened on one note.
 *
 * Selecting a context in the rail navigates here rather than swapping a
 * variable, so the URL says which context you are in and a reload keeps you
 * there. `?note=` extends that to *which note*, which is what makes a console
 * URL something you can send to somebody who already has access — no token, no
 * grant, just an address. See `noteHref`.
 *
 * **The query is a mirror, not a one-shot instruction**, and that is the whole
 * of file-page persistence on the web: `useNoteAddress` opens the note the URL
 * names *and* writes the URL back as the selection moves, so a refresh, a hard
 * reload, a bookmark or a copied address bar all return to the same file. It
 * used to do only the first, which meant the URL told the truth until somebody
 * tapped a second note, and never again after that.
 *
 * Both halves are one hook, in `features/`, for two reasons a route cannot
 * carry: what they have to get right is the order they run in relative to the
 * console layout's own effects, and what they have to *not* do is oscillate.
 * `noteAddress.ts` holds the rule as a pure function so both are testable, and
 * `useNoteUrl` holds the router half so that rule can stay router-free.
 *
 * `useRememberPlace` is the phone's half — a cold relaunch has no address bar
 * to read — and is a plain write with no bearing on what this renders. It is
 * fed the *addressed* note rather than the browser's selection, so what a
 * device restores is exactly what a reload would restore, and `placeFor`
 * refuses to record a context this account cannot reach.
 *
 * ## The URL is handed over as one fact: a context **and** a note
 *
 * Which it always was, and this route used to take it apart — passing the
 * `note` to `useNoteAddress` and leaving that hook to get its context from the
 * console's own state. The two disagree across a switch: pressing another
 * context replaces the address a commit or two before the console selects what
 * it names and before the file browser resets under it, so the URL's note
 * (`@supa`'s, or none) was reconciled against `@seyi`'s open one. What that did
 * is write the note from the context being *left* onto the address of the one
 * being entered — which then opened as a link into a context that has never had
 * that file, and was recorded on the device in that shape, so it happened again
 * on every later switch. `noteAddress.ts` holds the rule and the account of it.
 *
 * `placeFor` needs no separate guard for the same reason it is fed the URL's
 * note rather than the browser's selection: both halves of what it records come
 * from one address in one commit, so the record can only be wrong if the
 * address is. `contextSwitchRecord.test.ts` is what holds that end of it.
 */
export default function ContextBrowseRoute() {
  return <ContextBrowseScreen fromPath={false} />;
}

export function ContextBrowseScreen({ fromPath = false }: { fromPath?: boolean }) {
  const data = useConsoleData();
  const router = loggedRouter(useRouter(), "B");
  const cleanUrls = useCleanUrls();
  const slug = useContextSlug(data);
  const pathname = usePathname();
  const params = useLocalSearchParams<{ note?: string | string[]; comment?: string | string[] }>();
  const requested = fromPath ? noteFromPathSegments(params.note) : noteFromQuery(params.note);
  useEffect(() => { navLog("B.params", { keys: Object.keys(params), sel: data.selectedContextId, path: data.files.selectedPath }); }, [JSON.stringify(params), data.selectedContextId, data.files.selectedPath]);
  /*
    Clean URLs (SUPA-233): the address names a clean path (`notes-2/a-b.md`)
    or, from an old link, the stored one (`Notes/A B.md`). Either is looked
    up in the workspace's clean path map, never re-derived, so a clean path
    always opens the one note it was made for. Until the note-path index has
    answered, an unresolved address waits (the URL's context is held back from
    `useNoteAddress`) rather than opening a literal path that may not exist.
    Once it has, an unknown path opens as given, which is the old behaviour.
  */
  const cleanIndex = useCleanPathIndex(data.files.listings, data.files.linkPaths);
  const resolved = cleanUrls && requested !== null ? resolveCleanNotePath(cleanIndex, requested) : null;
  const waitingForIndex =
    cleanUrls && requested !== null && resolved === null && data.files.notePathsIndexed === false;
  const note = resolved ?? requested;
  /*
    A link to a comment thread, `?note=<path>&comment=<thread>`: the note opens at that thread's highlight with the
    thread open (`files/comments/wantedThread.ts`). Taken once, then dropped from the address, so a later note
    is pushed as usual and a reload doesn't open the thread again.
  */
  const comment = commentFromQuery(params.comment);
  useEffect(() => {
    if (note === null || comment === null) return;
    wantThreadIn(note, comment);
    router.setParams({ comment: undefined });
  }, [note, comment, router]);
  const viewedContext = selectedContext(data);
  /*
    The same `?note=` value, read again for its other half: `noteHref`'s
    anchor is embedded as `path#anchor` in this one query value rather than a
    second `?anchor=` parameter — the shape a per-message search hit already
    deep-links as (`apps/mcp/src/search/CONTRACT.md`) — so `note` and `anchor`
    are two reads of the same string, never two params that could disagree.
    Read alongside `note` rather than through `useNoteAddress`: an anchor is
    where to look inside the note the URL already names, never a second thing
    to reconcile against the browser's own selection, so it does not belong in
    that state machine. `BrowsePane` hands it to whichever communications view
    the open path resolves to, and it is inert everywhere else — an ordinary
    note never reads it.
  */
  const anchor = anchorFromQuery(params.note);

  useNoteAddress(
    data.files,
    { contextId: waitingForIndex ? null : contextIdForSlug(data.contexts, slug), note },
    data.selectedContextId,
    /*
      A navigation pushes, so the browser's own back button walks between
      notes; a correction replaces. See `useNoteUrl`.

      `pushable` is false while the address carries anything besides the note,
      because a push rebuilds the address out of the context and the note alone
      and would drop the rest — closing the settings overlay as a side effect
      of the open note changing underneath it, which is the defect that overlay
      exists to avoid. Read as "every key except these two" rather than by
      naming `settings`: this route is where a console query parameter lands,
      and the next one added would otherwise be dropped silently by a rule that
      had never heard of it. `comment` is the one exception: it is taken
      once, above, and a push that drops it is what should happen.
    */
    useNoteUrl(
      slug,
      Object.keys(params).every((key) => key === "note" || key === "slug" || key === "comment"),
      cleanUrls,
      cleanIndex,
    ),
  );

  /*
    Once the note the address asked for is open, move the address to that
    note's clean path with a replace (no history entry): an old `?note=` link,
    a gateway link naming the stored path, or a mixed-case path all end on the
    one canonical `/console/<workspace>/<clean-path>`. Skipped while the
    address carries anything besides the note (settings, connect), for
    `pushable`'s reason, and when the note has no clean path to give.
  */
  const onlyNoteParams = Object.keys(params).every((key) => key === "note" || key === "slug");
  const selectedPath = data.files.selectedPath;
  useEffect(() => {
    if (!cleanUrls || Platform.OS !== "web" || slug === null || note === null) return;
    if (waitingForIndex || selectedPath !== note || !onlyNoteParams) return;
    const href = noteHref(slug, note, anchor ?? undefined, { cleanUrls: true, index: cleanIndex });
    if (href.includes("?")) return;
    if (fromPath && pathname === href.split("#")[0]) return;
    router.replace(href);
  }, [anchor, cleanIndex, cleanUrls, fromPath, note, onlyNoteParams, pathname, router, selectedPath, slug, waitingForIndex]);
  useRememberPlace(placeFor(data.contexts, slug, note));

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
  const { presence, drawingCollaboration } = useNoteRoom({
    workspaceId: data.selectedContextId,
    endpoint: data.endpoint,
    // None for a note in the trash: read-only, and its room is not joined (`roomPathOf`).
    notePath: roomPathOf(data.files),
    conflicted: data.files.editor.status === "conflict",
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
    // Durable collaboration is a protocol capability advertised by the
    // bucket's generation marker. Older/legacy notes, encrypted notes and
    // newly-created local notes keep the ordinary editor until a read returns
    // a verified c2 generation; a gateway 404 during rollout therefore cannot
    // turn the legacy writer into an unsafe raw fallback.
    durable:
      data.files.editor.path?.endsWith(".md") === true &&
      !data.files.editor.path.endsWith(".excalidraw.md") &&
      data.files.editor.encrypted !== true &&
      data.files.editor.etag?.startsWith("c2.") === true,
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
  const summary = useMeetingSummary({
    workspaceId: data.visitor === undefined ? data.selectedContextId : null,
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
      {/* The first run's second half — see `SetupWidgetHost`. */}
      <SetupWidgetHost
        data={data}
        onOpenSettings={openSettings}
        onNavigate={(href) => router.push(href)}
        onConnectAgent={connectAgent}
      />
    </View>
  );
}
