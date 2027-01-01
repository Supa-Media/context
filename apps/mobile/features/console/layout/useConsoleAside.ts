import { useMeetingOverlay } from "../../meetings/useMeetingOverlay";
import { cloudIdOf } from "../cloudId";
import { ownPersonalContext } from "../identity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WELCOME_ROUTE } from "../../onboarding/route";
import { approvalsScope } from "../../approvals/scope";
import { useApprovals } from "../../approvals/useApprovals";
import { meetings } from "../../meetings/controller";
import { meetingPlace } from "../../meetings/useMeetingPlace";
import { NOTHING_OVER, showNote, meetingWorkspaces, useConsoleMeetingRoute, type MeetingRoute } from "../meetingPage/MeetingRouteContext";
import { useCarriesMeeting } from "../../meetings/carried";
import { RESUME_RECENT_WINDOW_MS, resumeRowFor } from "../../meetings/resume";
import { useEitherMeetingFlow } from "../../meetings/rebuiltViews";
import { useMeetingsSnapshot, useTick } from "../../meetings/useMeetings";
import { useResumeMeeting } from "../../meetings/useResumeMeeting";
import { MEETINGS_ALL, meetingsAskAction, type MeetingsPanelAsk } from "../../meetings/route";
import type { VoiceHost } from "../../voice/VoiceHost";
import { canCreateAnything } from "../files/createSheet";
import type { entryAt } from "../files/tree";
import { useContextHref, useContextPlaces } from "../useLastPlace";
import type { ConsoleContext, ConsoleData } from "../types";
import type { ConsoleRouter } from "./types";
import { useMeetingsSwitch } from "../plugins/meetingsOn";
import { useConsoleVaultRoute } from "../vault/route";
import { TEX_ROUTE } from "../../tex/texComputer";

/**
 * The right panel, the + menu's meeting rows, and the microphone's host:
 * everything the console layout builds for meetings and approvals.
 *
 * Lifted out whole and in order. It is one hook rather than three because its
 * callbacks reach state declared further down it — `showMeetings` opens the
 * panel through `setOpenAsideAt` — and
 * the recently-visited places are read in the middle of it, so they are
 * returned from here too rather than moved and made to run in a different
 * position.
 */
export function useConsoleAside({
  data,
  router,
  phone,
  insideContext,
  current,
  selectedEntry,
  meetingsAsked = null,
  meetingAt = null,
  whole = false,
  vaultAsked = false,
  texAsked = false,
  approvalsOnPhone = false,
}: {
  /** The phone shell has Tex beside a note, so what Tex is waiting on is read there too. */
  approvalsOnPhone?: boolean;
  /** `?vault=1` (or an old `?settings=vault`) is on the address. */
  vaultAsked?: boolean;
  /** `?tex=1` is on the address (`aside/texAsk.ts`). */
  texAsked?: boolean;
  data: ConsoleData;
  router: ConsoleRouter;
  phone: boolean;
  insideContext: boolean;
  current: ConsoleContext | null;
  selectedEntry: ReturnType<typeof entryAt> | null;
  /** `?meetings=` is on the address: `/meetings`, on a layout with a panel. */
  meetingsAsked?: MeetingsPanelAsk;
  /** `?meeting=`: the meeting, or the table of them, drawn where a note would be. */
  meetingAt?: string | null;
  /** A page has the whole window, the title bar with it. */
  whole?: boolean;
}) {
  /**
   * When something last asked for the panel's Meetings tab.
   *
   * The + menu's New meeting, and the title-bar pill that a folded panel
   * leaves behind. A counter for `asked`'s reason — recording twice in a
   * session is ordinary, and a boolean looks unchanged the second time.
   */
  const [meetingsAt, setMeetingsAt] = useState<number | null>(null);
  /*
    Whether this console has a right panel at all. `regionsFor` answers
    `hidden` at compact, and `asideToggleFor` is the question asked in the one
    place that decides it — a phone's meeting goes to its own screen instead,
    which is what `useMeetingFlow` does with no `onStarted`.
  */
  const hasAside = !phone;
  /*
    Open the panel on Meetings. Two counters because they are two facts — the
    panel has to be open (`OpenAsideOn`, which is inside the frame) and the tab
    has to be Meetings (`AsidePanel`, which is below it) — and nothing above
    `AppFrame` can call either directly.
  */
  const showMeetings = useCallback(() => {
    const at = Date.now();
    setOpenAsideAt(at);
    setMeetingsAt(at);
  }, []);
  /** When something last asked for the Vault tab (`?vault=1`), and the ask: the panel open on it. */
  const [vaultAt, setVaultAt] = useState<number | null>(null);
  const showVault = useCallback(() => {
    const at = Date.now();
    setOpenAsideAt(at);
    setVaultAt(at);
  }, []);
  /*
    The vault (`?vault=1`): a phone's page in the document slot, else the
    rail's tab, only inside a workspace and never on the demo or to a visitor
    (`vault/route.ts`).
  */
  const vaultIn = !data.demo && data.visitor === undefined && insideContext ? data.selectedContextId : null;
  const vaultRoute = useConsoleVaultRoute(router, vaultAsked, {
    available: vaultIn !== null,
    phone,
    workspaceId: vaultIn,
    selectedPath: data.files.selectedPath,
    onPanel: showVault,
  });

  /*
    Tex (`?tex=1`, where tex.lc sends somebody it has no Tex line to show):
    the panel opened on its Tex tab once, and the parameter off the address,
    as the vault's ask is; a phone has no panel, so its own Tex page instead.
  */
  const [texAt, setTexAt] = useState<number | null>(null);
  const handledTexAsk = useRef(false);
  useEffect(() => {
    if (!texAsked) {
      handledTexAsk.current = false;
      return;
    }
    if (handledTexAsk.current) return;
    handledTexAsk.current = true;
    if (phone) {
      router.replace(TEX_ROUTE);
      return;
    }
    router.setParams({ tex: undefined });
    const at = Date.now();
    setOpenAsideAt(at);
    setTexAt(at);
  }, [texAsked, phone, router]);

  /*
    A meeting's page, and the table of them, where a note would be
    (`meetingPage/MeetingRouteContext.tsx`). The homepage's visitor has no
    address to put one in.
  */
  const addressed = !data.demo && data.visitor === undefined;
  const { select, selectedPath } = data.files;
  const meetingPage = useConsoleMeetingRoute(router, meetingAt, { addressed, phone, selectedPath });
  /*
    Where a running meeting is worked in: its own page, or the note it was
    picked back up in. One answer for the pill in the title bar, a meeting
    just started and one resumed from anywhere.
  */
  const { openMeeting, closeMeeting } = meetingPage;
  /*
    Meetings turned off, here or in the person's own workspace: nothing starts
    one and its pages go. A meeting that is recording keeps its pill, its own
    page and End, so only the table of them closes.
  */
  const { on: meetingsOn, read: switchRead } = useMeetingsSwitch(data);
  const tableOff = !meetingsOn && meetingPage.at === MEETINGS_ALL;
  useEffect(() => {
    if (tableOff) closeMeeting();
  }, [tableOff, closeMeeting]);
  const here = insideContext ? (current?.slug ?? null) : null;
  const goToMeeting = useCallback(
    (id?: string) => {
      const { live, records } = meetings.getSnapshot();
      const record = id === undefined ? live : (records.find((each) => each.session.id === id) ?? live);
      const continued = record?.continues?.path;
      if (record != null && continued !== undefined && (!addressed || record.destination?.contextSlug?.replace(/^@/, "") === here?.replace(/^@/, ""))) {
        if (addressed) router.setParams(NOTHING_OVER);
        else closeMeeting();
        showNote({ selectedPath, select }, continued);
      } else if (addressed && (here === null || continued !== undefined) && record != null) router.push(meetingPlace(record, true) as never);
      else if (id !== undefined || record != null) openMeeting(id ?? record!.session.id);
    },
    [addressed, here, router, select, selectedPath, openMeeting, closeMeeting],
  );
  /*
    The title bar has the pill, so the one floating over every route stands
    down, unless a page that takes the whole window (Agent Mail, the
    Organization app) has taken the title bar with it. See
    `features/meetings/carried.ts`.
  */
  useCarriesMeeting(hasAside && !whole, hasAside ? goToMeeting : undefined);

  const places = useContextPlaces();
  const contextHrefFrom = useContextHref(data.contexts);
  /**
   * Starting a meeting, and where it lands on this screen.
   *
   * **No `page`**, and that is the destination decision rather than a
   * simplification: a meeting is written into the person's own inbox wherever
   * they are standing (`automaticDestination`), which is the privacy rule the
   * destination sheet used to hold with a row and an audience line. The sheet
   * is gone; the rule is not.
   *
   * `onStarted` is what makes a meeting stop being a page. It opens the right
   * panel and puts it on Meetings, so the note somebody was reading stays open
   * behind the recording — `router.push(meetingHref(id))` is what this
   * replaced, and the owner's words for that page were "the big ugly page".
   */
  /*
    The homepage's visitor records too, into their tab: a fixed destination,
    and on a phone a meeting shown by the homepage rather than pushed to a
    route that needs an account. See `features/home/meeting`.
  */
  const visitorMeetings = data.visitor?.meetings;
  const { startMeetingFlow, joinMeetingFlow, sheet: meetingSheet } = useEitherMeetingFlow({
    contexts: data.contexts,
    destination: visitorMeetings?.destination,
    onClaimName: data.demo ? undefined : () => router.push(WELCOME_ROUTE),
    onStarted: hasAside ? goToMeeting : visitorMeetings?.showOnPhone,
    visitor: visitorMeetings !== undefined,
  });

  /** Recording, or `null` on a console with no controller behind one, or with Meetings off. */
  const startMeeting = !meetingsOn || (data.demo && visitorMeetings === undefined) ? null : startMeetingFlow;
  /** Join and take notes, for a meeting on the calendar. Never on the demo or the homepage, which have no calendar. */
  const joinMeeting = data.demo || !meetingsOn ? null : joinMeetingFlow;
  /*
    Whether the phone's `+` has anything to offer — asked through the same
    function that decides which rows its sheet draws, so the key and its contents
    cannot disagree. See `files/createSheet.ts`.
  */
  const canCreate = canCreateAnything({
    canEdit: data.files.canEdit,
    meeting: startMeeting !== null,
  });

  /**
   * When something last asked for the panel to be opened.
   *
   * `showMeetings` is the caller. A counter rather than a boolean: asking
   * twice is ordinary, and the second ask must not look like a re-render.
   * `null` is "nobody has".
   */
  const [openAsideAt, setOpenAsideAt] = useState<number | null>(null);

  const meetingsSnapshot = useMeetingsSnapshot();
  // Off, the Mac's panel has nothing to start, and still holds a meeting that is running.
  useMeetingOverlay(data.demo || visitorMeetings || (!meetingsOn && meetingsSnapshot.live === null) ? null : ownPersonalContext(data.contexts)?.id ?? null, data.endpoint, startMeetingFlow, joinMeetingFlow, meetingsSnapshot);

  /*
    `/meetings` on a layout with a panel lands here with `?meetings=`. Open the
    panel on Meetings once — or, for the widget's Record, start a meeting,
    which opens it — then take the parameter off the address, so a reload or a
    trip back through history cannot reopen a panel somebody has since closed
    or record twice. `?quickAction=note` is consumed the same way. A recording
    waits for the controller, as the list's did: a cold start from the widget
    asks before it is configured.
  */
  const handledMeetingsAsk = useRef(false);
  useEffect(() => {
    if (meetingsAsked === null) {
      handledMeetingsAsk.current = false;
      return;
    }
    if (handledMeetingsAsk.current || !switchRead) return;
    const action = !meetingsOn ? "clear" : meetingsAskAction({
      ask: meetingsAsked,
      hasAside,
      canRecord: startMeeting !== null,
      ready: meetingsSnapshot.status === "ready",
      live: meetingsSnapshot.live !== null,
    });
    if (action === "wait") return;
    handledMeetingsAsk.current = true;
    router.setParams({ meetings: undefined });
    if (action === "record") startMeeting?.();
    else if (action === "open") showMeetings();
  }, [meetingsAsked, hasAside, meetingsOn, switchRead, startMeeting, meetingsSnapshot.status, meetingsSnapshot.live, showMeetings, router]);
  /*
    What the egress gate is holding for this person, in any of their contexts, drawn as
    cards inside the Tex chat, with the waiting count on the Tex tab (there is no Approvals tab since
    2026-11-19). Read here because the count has to be known before anybody opens the Tex tab. Off where there is no panel (a phone's
    console has none), on the demo, and with no context to ask about.
  */
  const approvalsIn = approvalsScope(data.contexts, data.selectedContextId);
  const approvals = useApprovals({
    workspaceId: approvalsIn.workspaceId,
    // Held in the asking connection's own workspace, so listed from all of them.
    // The pinned context is left out: it is reach, not membership (see scope.ts).
    workspaceIds: approvalsIn.workspaceIds,
    endpoint: data.endpoint,
    enabled: (!phone || approvalsOnPhone) && !data.demo && approvalsIn.workspaceId !== null,
  });

  const resumeMeeting = useResumeMeeting();
  /*
    The `+`'s Resume meeting row — the open note's meeting first, then the one
    that just stopped (`resumeRowFor`). Built here because this is where the
    recorder and the context meet: nothing below this layout knows whether this
    device can continue a meeting, whether one is recording, or which context a
    part started from the open note would be addressed to.

    The note is read from `baseline`, the saved text, so the row is about the
    meeting in the bucket and is not re-derived on every keystroke. No row on
    the demo console, to somebody who cannot write the note the part would be
    added to, or before the recorder has read what this device holds — a part
    in flight it has not loaded yet is exactly what `mayResume` refuses over.

    The clock ticks once a minute, and only while the newest meeting is inside
    the window, so "ended 4 min ago" stays true without re-rendering this layout
    for a meeting from last week.
  */
  const newestEnd = meetingsSnapshot.records[0]?.session.endedAt ?? null;
  const newestEndMs = newestEnd === null ? Number.NaN : Date.parse(newestEnd);
  const resumeClock = useTick(
    Number.isFinite(newestEndMs) && Date.now() - newestEndMs < RESUME_RECENT_WINDOW_MS,
    60_000,
  );
  const editorPath = data.files.editor.path;
  const editorBaseline = data.files.editor.baseline;
  const editorLocked = data.files.editor.readOnly || data.files.editor.encrypted;
  const resumeRow = useMemo(() => {
    if (data.demo || !meetingsOn || !data.files.canEdit || !insideContext || current === null) return null;
    if (meetingsSnapshot.status !== "ready") return null;
    const row = resumeRowFor({
      records: meetingsSnapshot.records,
      live: meetingsSnapshot.live,
      canContinue: meetingsSnapshot.canContinue,
      now: resumeClock === 0 ? Date.now() : resumeClock,
      openNote:
        editorPath === null || editorLocked || cloudIdOf(current) === null
          ? null
          : { contextSlug: current.slug, path: editorPath, markdown: editorBaseline },
    });
    if (row === null) return null;
    return { detail: row.detail, path: row.input.continues.path, slug: row.input.destination?.contextSlug ?? null, onResume: () => void resumeMeeting(row.input) };
  }, [
    data.demo,
    meetingsOn,
    data.files.canEdit,
    insideContext,
    current,
    meetingsSnapshot,
    resumeClock,
    editorPath,
    editorBaseline,
    editorLocked,
    resumeMeeting,
  ]);

  /** What the microphone over the note needs, which is only what this layout already knows. */
  const meetingRoute = useMemo<MeetingRoute>(
    () => ({ ...meetingPage, at: tableOff ? null : meetingPage.at, from: meetingWorkspaces({ demo: data.demo, contexts: data.contexts, selectedContextId: data.selectedContextId }), onNewMeeting: startMeeting }),
    [meetingPage, tableOff, data.demo, data.contexts, data.selectedContextId, startMeeting],
  );

  const voiceHost = useMemo<VoiceHost>(
    () => ({
      page: {
        context: insideContext ? current : null,
        notePath: selectedEntry?.kind === "file" ? selectedEntry.path : null,
        writable: selectedEntry !== null && !selectedEntry.readOnly,
        /*
          The entry's own answer to who can read it, which is the question the
          sheet asks and the one `kind` cannot answer: a personal workspace
          takes members, so `team` on a note inside one means real people. Left
          absent when a folder is on screen, and `audience.ts` treats absent as
          "not established" rather than as private.
        */
        noteVisibility: selectedEntry?.kind === "file" ? selectedEntry.visibility : undefined,
      },
      onRecordMeeting: meetingsOn ? startMeetingFlow : null,
      /*
        The corner is the `+` at every pointer density, so the editor draws no
        resting microphone there. Published rather than derived, because the
        fixture and the demo console are desktop-width consoles with no `+` —
        see `VoiceHost.createButton`.
      */
      createButton: !phone,
    }),
    [insideContext, current, selectedEntry, meetingsOn, startMeetingFlow, phone],
  );
  return {
    meetingsOn,
    meetingsAt,
    showMeetings,
    vaultAt,
    texAt,
    vaultIn,
    vaultRoute,
    meetingRoute,
    goToMeeting,
    places,
    contextHrefFrom,
    startMeetingFlow,
    meetingSheet,
    startMeeting,
    joinMeeting,
    canCreate,
    openAsideAt,
    approvals,
    resumeRow,
    voiceHost,
  };
}

export type ConsoleAside = ReturnType<typeof useConsoleAside>;
