import { useExportVisible } from "../../settings/DownloadRow";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FileBrowser } from "../../files/browser";
import { contextMoveNotices } from "../../files/contextMoveNotice";
import {
  storageMigrationWorthOffering,
  useStorageLayoutObservation,
  useStorageMigrationOffer,
} from "../../storage/StorageMigration";
import type { ConsoleData, selectedContext } from "../../types";
import { contextIntro, useContextIntro } from "../../contextIntro";
import { contextSetupFor, setupPromptVisible } from "../../setup";
import { useFoldersComing } from "../../useFoldersComing";
import { useInAppMessage } from "../../../messages/useInAppMessage";
import { missingFoldersEligible } from "../../files/mainFolderOffers";

/** The folder card after "Start fresh": being written, then written, then gone. */
export type LayingOut = "writing" | "done" | null;

/** How long the ticked folders stay once the layout has landed. */
export const LAYOUT_LANDED_MS = 2500;

/**
 * What the band above the note has to say, and whether it has anything: the
 * missing bucket, the broken manifest, the setup offer, the intro sentence,
 * moves into other contexts and the storage-layout offer.
 */
export function useBrowseNotices({
  data,
  files,
  current,
  compact,
  quiet = false,
  onNote = false,
}: {
  data: ConsoleData;
  files: FileBrowser;
  current: ReturnType<typeof selectedContext>;
  compact: boolean;
  /** A page that is the only message on screen (`NotFoundNote`): the intro line steps aside for it. */
  quiet?: boolean;
  /** A note is what is on screen, rather than a list of them. */
  onNote?: boolean;
}) {
  /*
    `=== null`, and never `!== undefined`. A binding that has not answered is
    not a context without one — see `ConsoleData.storage`. The `!data.loading`
    that used to stand here looked like the same guard and was not: `loading`
    is the *workspace list*, and the binding is a round trip behind it, so this
    banner offered to connect a bucket that was already connected on every
    refresh.
  */
  const noBucket = data.storage === null;
  /*
    THE CONTEXT NOBODY FINISHED SETTING UP.

    A layout is chosen in `/welcome` or `/workspace/new`, and both can be left
    for good: the managed-storage card goes to Stripe, and Stripe returns to
    Premium settings because those flows are component state with no URL to
    resume. What that leaves is an owner in this console, on a verified and
    entirely empty bucket, being told by the notice below that `privacy.md`
    could not be read — with nothing on screen that would write one.

    So the offer is drawn here, in the band that is already about the state of
    this context's storage. `../setup.ts` owns when, and it is deliberately
    narrow: a bucket the verifier has positively reported as empty, never one
    it has not looked in.
  */
  const setup = contextSetupFor({
    role: current?.role,
    storage: data.storage,
    /*
      The listing in front of the person, not the binding's memory of one.

      `scaffoldReason` is written only by verification, so a context filled in
      by a connected AI client still carries `empty` — which is how the first
      version of this card came to announce "This context is empty" over a
      workspace full of notes. The root listing is the live answer and
      `contextSetupFor` treats an unread one as silence.
    */
    root: files.listings[""],
    structureTemplate: current?.structureTemplate,
  });
  /*
    A LAYOUT ON ITS WAY IS NOT A BROKEN MANIFEST.

    For the seconds after "Start fresh" the bucket has no `privacy.md` yet, and
    this band used to say so as a fails-closed privacy warning — to somebody
    who had signed up a moment before. While the layout is being written the
    document area shows the folders being written instead (`setup.kind ===
    "writing"`, drawn by `LayingOutPage` where a note would be), and the
    warning waits for a manifest that is actually missing.
  */
  const writing = setup.kind === "writing";
  /*
    And when it lands, the root is read again. Listings are actions, not
    subscriptions, so the empty root read while the layout was on its way
    would otherwise stay on screen until somebody reloaded.

    A layout that landed *written* keeps its card a moment longer with every
    row ticked, so the person who watched the spinners sees them finish
    rather than the card vanishing — the first run sends people here the
    moment the layout is queued, and this card is that step's screen now.
  */
  const [landed, setLanded] = useState(false);
  const wasWriting = useRef(false);
  const landedWritten = data.storage?.scaffoldReason === "created";
  useEffect(() => {
    if (wasWriting.current && !writing) {
      files.ensureListing("", true);
      if (landedWritten) setLanded(true);
    }
    wasWriting.current = writing;
  }, [files, writing, landedWritten]);
  useEffect(() => {
    if (!landed) return;
    const handle = setTimeout(() => setLanded(false), LAYOUT_LANDED_MS);
    return () => clearTimeout(handle);
  }, [landed]);
  const foldersComing = useFoldersComing(writing, files.listings[""]);
  const layingOut: LayingOut = writing ? "writing" : landed ? "done" : null;
  /*
    Ask the bucket before offering anything, once per context.

    `storageMigrationWorthOffering` now needs the bucket to have *answered*
    that it has never run this, and for a context migrated before any of that
    was recorded the answer only exists once somebody asks. This asks — it runs
    no migration and writes nothing to the bucket — and the notice below stays
    away until it comes back. The owner gate is the same one the control has:
    `updateStorageLayout` is `undefined` for anybody else, and so is this.
  */
  useStorageLayoutObservation(
    files.updateStorageLayout === undefined ? null : files.contextId,
    data.storage,
    data.storageActions?.observeLayout,
  );

  /**
   * The one-time storage-layout update, offered where it can be ignored.
   *
   * It used to be a gear in the file tree's toolbar — permanent chrome for an
   * operation somebody runs once or never — and it is a line in this band
   * instead, with its permanent home in Settings → Storage. Both surfaces are
   * gated on the same absent-or-present `updateStorageLayout`, which is
   * owner-only; nothing here decides who may run it.
   *
   * The workspace is what the *browser* says it is, not the console: this
   * notice belongs to the listings on screen, and `files.contextId` is what
   * everything else in this pane is drawn from while a switch settles.
   *
   * `storageMigrationWorthOffering` is the half that belongs to the notice
   * and not to the control — see its own comment. An owner with no bucket
   * connected is being told so by the warn notice below, and offering to
   * reorganize the hidden files of a bucket that does not exist under it is
   * noise at the worst possible moment.
   */
  /*
    "Add the five main folders?": the owner of a real workspace whose root
    lacks one of the main folders; never the homepage's visitor, the demo,
    or a website page. Answered once, either way, on the account
    (`missing-folders`). Not while a new workspace's folders are being written,
    or before they are read: it offered to add the five folders already on their way.
    The band itself is `MainFoldersNotice`, drawn by `BrowseNotices`.
  */
  const missingFolders = useInAppMessage({
    id: "missing-folders",
    workspaceId: files.contextId,
    eligible:
      !foldersComing &&
      missingFoldersEligible({
        canEdit: files.canEdit,
        root: files.listings[""],
        role: current?.role,
        visitor: data.visitor !== undefined,
        demo: data.demo === true,
        selectedPath: files.selectedPath,
      }) && files.contextId !== null,
    deviceKey: null,
  });
  const storageMigration = useStorageMigrationOffer(
    files.updateStorageLayout === undefined || !storageMigrationWorthOffering(data.storage)
      ? null
      : files.contextId,
  );
  /*
    WHAT THIS CONTEXT IS TO THE PERSON READING IT — ONE BAND, ANSWERED ONCE.

    Browse is the pane where an absence is invisible: a folder the owner keeps
    private does not appear in the tree, so somebody reading a short list has no
    way to tell a small context from a filtered one. That is why a sentence
    exists here at all, and why it is drawn wherever you are rather than only
    where nothing is open — a team link opens straight into a note, so the
    reader with the least context was the one nobody told.

    What that argument never licensed is the screen it produced: two permanent
    full-width bands, stacked, above every note of a context somebody visits
    daily, under a `team level only` chip already saying the same thing. The
    fact is a *status* and the status has a home — the chip, on every route of
    this context, with `tierExplanation` on the members card for anybody who
    wonders what it means. A band is for what this reader has not been told yet,
    so it is shown until it is answered and the answer is written down per
    context. `contextIntro.ts` holds both halves of that argument.

    Once per screen, still: this is the only place it is built, and it reaches a
    note through `notices` and a folder through the page scroller — the two
    branches at the foot of this file, never both.

    `null` for an owner, and `null` while the role is still loading — by
    construction in `tierSentence` rather than by a check here; see its comment.
  */
  const intro = contextIntro({
    role: current?.role,
    pinned: current?.pinned,
    canEdit: files.canEdit,
    readOnlyReason: files.readOnlyReason,
  });
  const introAnswer = useContextIntro(
    current?.id ?? null,
    intro === null ? null : intro.kind,
    data.demo !== true && (!compact || onNote),
  );
  /*
    The demo keeps its line permanently, and it is the one case where that is
    right: on the landing page this band reads "This is a demo. Sign in to edit
    your own workspace", which is the page's call to action rather than an
    orientation somebody is finished with. Nothing is written down for it and
    there is no control to press.
  */
  /*
    AND A PHONE KEEPS ITS LINE, BECAUSE A PHONE HAS NO CHIP.

    The whole argument for answering this band is that the fact it states does
    not go anywhere: `team level only` is on the chip, on every route. That is
    true at a pointer width and **false at `compact`** — `TierChip` has one call
    site, `topTrailing={phone ? <note actions> : <TierChip …>}`, and `phone`
    there is this same `densityFor(width) === "compact"`. At a phone's width the
    frame draws no chip, so answering the band would leave a `member` reading a
    filtered listing with nothing on screen saying things are missing from it.

    This is the second time that has been reached. The comment this block
    replaced recorded the first — *"a safeguard asserted in a comment and
    missing from the screen is worse than none, because it stops anybody
    looking for the real one"* — about the same chip and the same density.

    Drawn without a control rather than with one that does nothing: a `Got it`
    that comes back on the next load reads as broken. The phone still gains
    the real win of one band instead of two stacked.

    The other fix is to give the phone a chip. That is a change to what the
    phone's trailing capsule holds, which the layout argues at length is
    spoken for by the note's own actions — a design decision rather than this
    one, and the conservative half is here.

    OVER A NOTE ON A PHONE IT CAN BE ANSWERED (Quiet, 2026-12-22). A team link
    lands on a note, so it is still said there; but it was the first two lines
    of every page a member ever opened. Answered once, it is off the notes, and
    it stays, unanswerable, on Folders and each folder's page, where the list
    it explains is.
  */
  const introVisible =
    !quiet && intro !== null && (data.demo === true || ((compact && !onNote) || introAnswer.visible));

  /*
    MOVES INTO ANOTHER CONTEXT, WHICH FINISH AFTER THE PRESS THAT STARTED THEM.

    Every other operation reports itself by the tree changing while somebody
    watches. This one can still stop minutes later, in a scheduled action on a
    server, with nothing on this device involved, so a move that failed or left
    something behind gets a line here. One under way, or done, says nothing.

    Dismissal is per move, and it is written down: a finished row stays
    listable for a day, so a set that lived only here meant the same line on
    every launch until it aged out — a Dismiss button that worked until you
    closed the app. The durable half is `dismissContextMove`; this set is what
    covers the round trip.
  */
  const [dismissedMoves, setDismissedMoves] = useState<ReadonlySet<string>>(new Set());
  const moveNotices = useMemo(
    () => contextMoveNotices(files.contextMoves, dismissedMoves),
    [files.contextMoves, dismissedMoves],
  );

  const notesVisible = useExportVisible(files.workspaceExport);
  const imagesVisible = useExportVisible(files.imageExport);
  const hasNotice =
    notesVisible || imagesVisible ||
    introVisible ||
    setupPromptVisible(setup) ||
    noBucket ||
    files.notice !== null ||
    moveNotices.length > 0 ||
    missingFolders.visible ||
    storageMigration.visible;

  return {
    noBucket,
    setup,
    layingOut,
    storageMigration,
    missingFolders,
    intro,
    introAnswer,
    introVisible,
    setDismissedMoves,
    moveNotices,
    hasNotice,
  };
}

/** What `useBrowseNotices` hands back. */
export type BrowseNoticeState = ReturnType<typeof useBrowseNotices>;
