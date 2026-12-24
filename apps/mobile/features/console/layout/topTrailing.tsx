import type { ComponentProps, RefObject } from "react";
import { View } from "react-native";
import { FrameIconButton } from "../../app/AppFrame";
import { StagingPill } from "../../app/StagingNotice";
import { ConsoleLiveMeeting } from "../ConsoleLiveMeeting";
import { TierChip } from "../ConsoleShell";
import { settingsHref } from "../nav";
import { SETTINGS_HOME } from "../settings/sections";
import type { ConsoleContext, ConsoleData } from "../types";
import { NoteLimitChip, StorageChip } from "./chrome";
import { PhoneNoteTrailing } from "./PhoneNoteBar";
import type { ConsoleRouter } from "./types";

/**
 * The trailing group of the console's top bar.
 *
 * A function returning the element rather than a component, so the tree the
 * console layout renders is exactly the one it rendered when this was inline:
 * no extra fibre in `AppFrame`'s slots, nothing a render test can find twice.
 */
export function consoleTopTrailing({
  phone,
  onOpenActions,
  actionsRef,
  showMeetings,
  data,
  insideContext,
  current,
  router,
  note = null,
}: {
  /** The note the phone's bar is over, with what its Share needs; `null` off a note and on a page. */
  note?: Omit<ComponentProps<typeof PhoneNoteTrailing>, "data" | "onOpenActions" | "actionsRef"> | null;
  phone: boolean;
  /**
   * Opens the note-actions sheet. Absent when the open note or folder has no
   * action this person may take, and the ••• is then not drawn.
   */
  onOpenActions: (() => void) | undefined;
  /** The ••• button's own view, so the sheet opens from its rect (`NoteActionsSheet`). */
  actionsRef?: RefObject<View | null>;
  showMeetings: () => void;
  data: ConsoleData;
  insideContext: boolean;
  current: ConsoleContext | null;
  router: ConsoleRouter;
}) {
  /*
    Absent on a phone, where both chips have moved to the foot of the
    context's own page — `features/console/files/contextFoot.ts` composes
    the line and `FolderView` draws it.

    (This used to cite `ContextFoot` and `Explorer`'s `vault` slot. There
    is no such component — the module is `files/contextFoot.ts` — and the
    `vault` slot went with the phone's file tree, so the citation pointed
    at one name that never existed and one that no longer does.)

    They are facts *about the context you are in*: which bucket it is
    bound to, and what you are allowed to see in it. Under the context's
    own heading, at the foot of the page that lists it, they read as a
    caption. Floating over the note in the top-right corner of a 390pt
    screen they read as chrome about the note, which is what they were
    being mistaken for — and getting them there cost a bordered pill
    wrapping two bordered pills.

    The pointer layout keeps them in the bar. It has the width, the bar
    has a surface of its own to sit them on, and the tree's foot there is
    a 26pt strip at the bottom of a 260pt column rather than a page's.
  */
  if (phone && note !== null) {
    return <PhoneNoteTrailing data={data} {...note} onOpenActions={onOpenActions} actionsRef={actionsRef} />;
  }
  return (
    phone ? (
      /*
        Obsidian's trailing group, holding the one action the note has
        that is not on the bottom toolbar.

        `AppFrame` draws the capsule; this passes what goes in it. Absent
        rather than dimmed when there is nothing to share — `menu.ts`
        states the rule for exactly this case, and an empty capsule
        floating over a note is chrome about nothing.

        It raises the dialog through `barDialog`, which `ExplorerDialogs`
        already renders below with its own `canShare` re-check. A second
        `ShareDialog` mounted here would be a second contract for one
        offer.
      */
      /*
        One control, not two.

        This group used to carry a padlock beside the share icon. They
        were two controls for one question — and worse, they overlapped
        on the dangerous state: the padlock cycled private → team →
        *link anyone can open*, minting exactly the share row the sheet's
        own "Create link" minted. Most notes sit at `team` already by
        folder inheritance, so a note was one tap on an unlabelled 20pt
        icon away from a link that needs no account.

        Audience lives inside the sheet now, as named positions with the
        public step confirmed in words — `ShareDialog`'s `onSetScope`
        carries the full argument. `scope.ts` is untouched: it is still
        the pure model of what the positions are and how to move between
        them, and `setScope` is still the single point every surface goes
        through. Only the control that drove it changed.
      */
      /*
        **Share moved into •••** (owner, 2026-09-27, the phone artboards,
        screens 1 and 7). ••• raises the note-actions sheet (`NoteActionsSheet`),
        whose first row is this Share, raised through the same `barDialog`.
        One control for the note's verbs rather than one per verb, because
        iPhone Safari has no right-click to reach the rest.
      */
      /*
        **The eye moved into •••** (owner, 2026-10-13, the note top bar
        boards): it was the least important button on the bar, and reading
        mode is the sheet's first row now (`noteActionItems`). That leaves
        ••• alone here, the same round key as ‹ on the other side.
      */
      onOpenActions === undefined ? undefined : (
        <View ref={actionsRef} collapsable={false}>
          <FrameIconButton
            label="Note actions"
            icon="more"
            grouped
            onPress={onOpenActions}
            testID="note-actions"
          />
        </View>
      )
    ) : (
      <>
        {/*
          Report a problem left the bar for the account menu (Dev2, 2026-11-19,
          on the top-right corner: "remove"), where the phone already had it;
          the light/dark switch went to the bottom bar ("find another place
          for this"), beside the save cloud. See `Status`.
        */}
        {/*
          A meeting that is running while the panel it lives in is folded
          away. It draws nothing when the panel is open — the card is
          right there — and nothing when nothing is recording, which is
          almost always. See `ConsoleLiveMeeting`.
        */}
        <ConsoleLiveMeeting onOpen={showMeetings} />
        {/*
          Whether the last keystroke is in the bucket moved to the end of the
          bottom bar (Dev2, 2026-11-19: "put on the bottom"); see `Status`.
        */}
        {/*
          Gated on `insideContext`, and the two chips beside it are not.
          That is deliberate rather than an oversight to tidy: a bucket is
          one fact about the selected context, but a tier is a claim about
          what *you* can see, and on an all-contexts route you may be
          looking at three contexts you hold three different roles in. One
          chip cannot speak for them, and the wrong direction for it to be
          wrong in is "you are seeing everything".
        */}
        {insideContext ? <TierChip role={current?.role} /> : null}
        <StorageChip
          data={data}
          onOpenSettings={
            current === null
              ? undefined
              : /*
                  `setParams` inside a context, a push out of one.

                  Both open the overlay now — it draws on every console
                  route — but only a context route carries the note in
                  its URL, and `setParams` is what keeps it there while
                  settings is over the top of it. From Map or Connections
                  there is no note to keep, and the push names the
                  context whose binding this chip is stating.
                */
                insideContext
                ? () => router.setParams({ settings: SETTINGS_HOME })
                : () => router.push(settingsHref(current.slug))
          }
        />
        {/*
          The free plan's count from nine tenths of its cap, into the
          context's Premium settings. Only ever for the selected context's
          owner — `useNoteLimit` asks nothing for anybody else.
        */}
        <NoteLimitChip
          data={data}
          onOpenPremium={
            current === null
              ? undefined
              : insideContext
                ? () => router.setParams({ settings: "premium" })
                : () => router.push(settingsHref(current.slug, "premium"))
          }
        />
        <StagingPill />
      </>
    )
  );
}
