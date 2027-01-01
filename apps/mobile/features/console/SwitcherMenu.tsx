import { useRef, useState } from "react";
import { StyleSheet, View, type GestureResponderEvent } from "react-native";

import { PressRow } from "../design/components/Button";
import { Icon } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { fonts, layout, radii, space, touchType } from "../design/tokens";
import { useChaosView } from "../chaos/ChaosContext";
import { chaosWord, scoreShown, shownScore } from "../chaos/chaosModel";
import { openFeedback } from "../feedback/request";
import { useCanSendFeedback } from "../feedback/transport";
import { offerOwnContext } from "../onboarding/route";
import { Avatar } from "./AccountBlock";
import {
  AccountCard,
  type AccountCardAnchor,
  type AccountCardRow,
  type AccountCardSection,
} from "./AccountCard";
import { atName } from "./format";
import { isOwnWorkspace, railGroup } from "./rail";
import { useTrashRoute } from "./trash/TrashRouteContext";
import { useMailRoute } from "./mail/page/MailRouteContext";
import { useOrgRoute } from "./organization/page/OrgRouteContext";
import { useVaultRoute } from "./vault/route";
import { useOnThisMac } from "./files/device/useLocalNotes";
import { placeLine, tellsPlaces } from "./storage/macHost";
import { PlaceIcon } from "./storage/PlaceIcon";
import { canHostLocally } from "./storage/useLocalHosting";
import { selectedContext, type ConsoleData } from "./types";
import { useWorkspaceIcons } from "./useWorkspaceIcons";
import { WorkspaceMark } from "./WorkspaceMark";

/**
 * The account button at the foot of the sidebar, and the workspace switcher
 * behind it.
 *
 * ## Why it is at the bottom now
 *
 * It was a chip at the leading edge of the title bar, naming the open
 * workspace, with a row of recent-workspace marks and a chevron at the foot of
 * the file tree opening the same menu. The owner asked for Discord's shape
 * instead (2026-09-26): one button at the bottom left carrying *you* — your
 * avatar and name, with the workspace you are in under it — that opens a card
 * holding everything else. So the chip and the foot row are gone and this is
 * the one door on a pointer layout. The breadcrumb's head still names the
 * workspace you are in, so nothing that said "where am I" was lost.
 *
 * ## A phone opens the same card under its button
 *
 * `trigger="phone"` is the top-left account slot of the phone shell (owner,
 * 2026-09-27, the phone artboards, screen 9): the workspace's mark, or, for
 * the homepage's visitor, a "Sign in" pill in the same place. Pressing it
 * opens the same `AccountCard` a pointer gets, under the button, with no
 * bottom sheet (the approved mock, Dec 10): your workspaces with the current
 * one swiped, Shared with me, New workspace, then Settings, Meetings and Tex
 * (a phone has no right rail), Invite, Trash and Sign out. Rows are words
 * only and stand 44 tall for a thumb. It replaced two things that had forked:
 * the phone's own `AccountBlock` menu and the chip row of workspaces above
 * the path (`ContextStrip`), since switching workspaces lives here now.
 *
 * ## What it keeps
 *
 * `railGroup` is still the source of the list — your personal workspace
 * pinned first and marked "yours", everything after it in the order the
 * control plane sent (§1464). Every row and every condition on it is the one
 * the title-bar chip had: Meetings, "Claim your @name", New workspace,
 * Settings, Leave on a workspace you do not own, Sign out. Only the container
 * changed.
 *
 * ## Two triggers, one list
 *
 * `"row"` is the full button at the foot of the file tree. `"avatar"` is the
 * same menu behind your avatar alone, which `AppFrame` puts at the leading end
 * of the status bar whenever the tree is folded away or the route has none —
 * without it, folding the tree would take the only sign-out with it. A prop
 * rather than a second component, because the list behind it is the part that
 * must not fork: every row is conditional, and two copies is how one of them
 * ends up with a condition the other lost.
 */
export type SwitcherMenuId =
  | `ctx:${string}`
  | "meetings"
  | "tex"
  | "claim"
  | "new"
  | "settings"
  | "invite"
  | "leave"
  | "signout"
  | "feedback"
  | "signin"
  | "signup"
  | "app"
  | "whatsnew"
  | "shared"
  | "trash"
  | "mail"
  | "org"
  | "vault"
  | "chaos";

export function SwitcherMenu({
  data,
  label,
  onOpenContext,
  onOpenMeetings,
  onOpenTex,
  onClaimContext,
  onNewWorkspace,
  onOpenSettings,
  onOpenHosting,
  onInviteFriends,
  inviteDetail,
  onLeaveContext,
  onSignOut,
  onSignIn,
  onCreateAccount,
  onOpenApp,
  whatsNew,
  shared,
  trigger = "row",
  phoneNamed = false,
  phoneFoot,
}: {
  data: ConsoleData;
  /** The workspace you are in, as `@name` — the button's second line. */
  label: string;
  onOpenContext: (slug: string) => void;
  onOpenMeetings?: () => void;
  /**
   * Tex's hub, your own page at `/tex/@<handle>` (Dev2, 2026-11-06: "put some
   * entrypoint in the settings next to meetings"). A row right after Meetings,
   * only for the owner of a personal workspace, the one person `/tex` has a
   * page for.
   */
  onOpenTex?: () => void;
  onClaimContext?: () => void;
  onNewWorkspace?: () => void;
  onOpenSettings?: () => void;
  /** Settings, Hosting for the workspace you are in: where it lives, and the way to move it (SUPA-544). */
  onOpenHosting?: () => void;
  /**
   * Invite friends past the waitlist, from the referrals artboard
   * (2026-09-29). The community's join link was here too until Dev2 took it
   * off the card (2026-10-18). Offered only where the caller
   * has somewhere to take them; `inviteDetail` is "2 left" when invites can
   * be sent, so the count is on the row before the dialog opens.
   */
  onInviteFriends?: () => void;
  inviteDetail?: string;
  /**
   * Leave the context you are in. Omitted where there is nothing to leave —
   * `leaveWorkspace` refuses an owner (`OWNER_CANNOT_LEAVE`), so the caller
   * decides whether it applies at all. Only ever the *current* context: a list
   * of workspaces each with a destructive row beside it is a menu you stop
   * reading.
   */
  onLeaveContext?: () => void;
  onSignOut?: () => void;
  /** The homepage's visitor, who has no account to sign out of. */
  onSignIn?: () => void;
  onCreateAccount?: () => void;
  /** …or who is signed in and reading it: the way back to their own. */
  onOpenApp?: () => void;
  /**
   * The newest devlog week, when there is one to show: a row after Settings,
   * with a dot while it is unread (`whatsNew/`). Omitted for the homepage's
   * visitor, who has the devlog page in the sidebar already.
   */
  whatsNew?: { week: number; unread: boolean; onOpen: () => void };
  /**
   * @shared: everything people shared with you by name, across workspaces you
   * may not be in (Dev2, 2026-10-14, board A). A row under your workspaces,
   * labelled `@shared` and nothing else, with a dot while something new has
   * arrived since you last opened it. Omitted for the homepage's visitor and
   * the demo, which have nobody to have shared anything with them.
   */
  shared?: { unseen: number; onOpen: () => void; /** You are on @shared: its row is ticked, no workspace's is. */ here?: boolean; /** The menu opened or closed: the list behind the row loads only while it is open. */ onMenu?: (open: boolean) => void };
  /**
   * `"phone"`: the top-left account slot, opening the card under it, see
   * the header. A visitor who is not signed in sees a "Sign in" pill there.
   */
  trigger?: "row" | "avatar" | "phone";
  /**
   * On the phone's two top pages, Inbox and Folders: the mark with the
   * workspace's @name and a ⌄ beside it, the line above the page's title
   * (board 1 of `meeting-2026-10-17/phone-inbox/`). Below them the slot is ‹.
   */
  phoneNamed?: boolean;
  /** The whole width of the phone's files drawer: its name over this line, with ⌄ at the far end. */
  phoneFoot?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const trash = useTrashRoute();
  const mail = useMailRoute();
  const org = useOrgRoute();
  const vault = useVaultRoute();
  const chaosView = useChaosView();
  const triggerRef = useRef<View>(null);
  const [anchor, setAnchor] = useState<AccountCardAnchor | null>(null);
  const iconFor = useWorkspaceIcons();
  const canReport = useCanSendFeedback();
  const current = selectedContext(data) ?? undefined;

  /*
    `offerOwnContext` decides whether the claim is on offer at all — the prop
    only says whether this caller can perform it. `creatable` is the caller's
    answer too: the landing page mounts a picture of the console with nowhere
    to send anybody, so "New workspace" is offered exactly where there is a
    handler for it.
  */
  const claimable =
    onClaimContext !== undefined &&
    offerOwnContext({ contexts: data.contexts, loading: data.loading });
  const group = railGroup({
    contexts: data.contexts,
    claimable,
    creatable: onNewWorkspace !== undefined,
  });

  /*
    Something moved in a workspace you are not looking at. The name is drawn
    in bold in the card, and the button says so in its label.
  */
  const elsewhere = group.contexts.some(
    (context) => context.hasNewActivity === true && context.slug !== current?.slug,
  );
  // Something new (a changed workspace, an unread week, something shared with
  // you) is said in the button's name and drawn in bold in the menu, never as
  // a dot (guide section 4).
  const sharedNew = (shared?.unseen ?? 0) > 0;

  const phone = trigger === "phone";
  /*
    The phone's sheet draws its marks in a 28pt slot and its glyphs at 19, so
    every label starts on one edge (Dev2, 2026-11-06); the pointer card keeps
    its 14pt glyphs. One list of rows either way, so only the size forks.
  */
  /*
    The pointer card's rows are words alone, as the approved mock draws them
    (Sayo, Dec 10): a picture leads a workspace, and nothing leads an action.
    The phone's sheet keeps its glyphs, so every label starts on one edge.
  */
  /*
    The card's rows are words alone on every width, as the approved mock draws
    them (Sayo, Dec 10): a picture leads a workspace, and nothing leads an
    action. `glyph` stays the one switch, so an icon can come back in one place.
  */
  const glyph = (_name: Parameters<typeof Icon>[0]["name"]): undefined => undefined;
  // Where each one lives, once one of them lives somewhere else: with all of them in the cloud it is noise.
  const placesTold = tellsPlaces(data.contexts);
  const heldHere = useOnThisMac(data.contexts);
  const onThisMac = (context: (typeof data.contexts)[number]) => (context.id === current?.id ? data.files.onThisMac === true : heldHere(context.id));
  const place = (context: (typeof data.contexts)[number]) => placeLine(context, onThisMac(context), context.id === current?.id ? data.macHost : undefined);
  // The phone's foot is where somebody away from the Mac sees which one it is, and whether it is awake.
  const footLine = current?.hosting === "local" ? place(current) : phoneFoot;
  const workspaces: AccountCardRow[] = [
    /*
      The claim entry takes the **pinned top slot**, which is `railGroup`'s own
      rule: it is the placeholder for exactly the row that would be there.
    */
    ...(group.claim && onClaimContext
      ? [{ id: "claim", label: "Claim your @name", leading: glyph("plus"), testID: "switcher-claim" }]
      : []),
    ...group.contexts.map((context) => ({
      id: `ctx:${context.slug}`,
      label: atName(context.slug),
      /*
        Said, not just drawn: a dot only sighted people get is the failure
        `ContextStrip`'s own rule names.
      */
      accessibilityLabel: [
        atName(context.slug),
        ...(context.hasNewActivity && context.slug !== current?.slug ? ["which has changed"] : []),
        ...(placesTold ? [place(context)] : []),
      ].join(", "),
      /*
        `isOwnWorkspace` rather than `pinned`: `pinned` is the read-only demo
        workspace the control plane appends, and "yours" belongs on the
        personal workspace you own.
      */
      detail: isOwnWorkspace(context) ? "yours" : undefined,
      // A picture, not a second line: the words made every row twice as tall (Dev2, 2026-12-31).
      trailing: placesTold ? <PlaceIcon local={context.hosting === "local"} words={place(context)} /> : undefined,
      /*
        Something new in a workspace you are not in: its name is bold, not
        dotted (guide section 4). Where you are is never news.
      */
      badge: context.hasNewActivity === true && context.slug !== current?.slug,
      leading: (
        <WorkspaceMark
          label={atName(context.slug)}
          tone={context.status}
          icon={iconFor(context)}
        />
      ),
      checked: context.slug === current?.slug && shared?.here !== true,
      testID: `switcher-context-${context.slug}`,
    })),
    /*
      After your workspaces and before New workspace: it sits beside them the
      way Drive's Shared with me sits beside My Drive, and it is a place you
      open, not one you make. Just `@shared` — no "Shared with me" beside it
      (Dev2, 2026-10-14).
    */
    ...(shared
      ? [{
          id: "shared",
          // The mock's words on the pointer card; the phone keeps its @shared row.
          label: "Shared with me",
          muted: true,
          // Bold while something is new, and said in the name for a screen reader.
          accessibilityLabel: sharedNew ? `@shared, ${shared.unseen} new` : undefined,
          badge: sharedNew,
          checked: shared.here === true,
          leading: undefined,
          testID: "switcher-shared",
        }]
      : []),
    ...(group.create && onNewWorkspace
      ? [{
          id: "new",
          label: "New workspace",
          muted: true,
          leading: undefined,
          testID: "switcher-new",
        }]
      : []),
  ];

  const chaosResult = chaosView !== undefined && scoreShown(chaosView.result) ? chaosView.result : null;
  const chaos =
    phoneNamed && chaosResult !== null
      ? `Chaos ${shownScore(chaosResult.score)} · ${chaosResult.word ?? chaosWord(chaosResult.score)}`
      : null;

  const places: AccountCardRow[] = [
    /*
      Settings heads the group (Dev2, 2026-10-18): it is the row people come
      to this card for most.
    */
    ...(onOpenHosting && current?.kind === "shared" && (placesTold || canHostLocally())
      ? [{ id: "hosting", label: `Where ${atName(current.slug)} lives`, leading: glyph("laptop"), testID: "switcher-hosting" }]
      : []),
    ...(onOpenSettings
      ? [{ id: "settings", label: "Settings", leading: glyph("gear"), testID: "switcher-settings" }]
      : []),
    /*
      Meetings and Tex live in the right rail on a pointer layout (Steve,
      Dec 9; the approved mock), so only the phone, which has no rail, keeps
      them here.
    */
    ...(phone && onOpenMeetings
      ? [{ id: "meetings", label: "Meetings", leading: glyph("calendar"), testID: "switcher-meetings" }]
      : []),
    ...(phone && onOpenTex && data.contexts.some(isOwnWorkspace)
      ? [{ id: "tex", label: "Tex", leading: glyph("chat"), testID: "switcher-tex" }]
      : []),
    /*
      A phone has no right rail, so its Vault is a button here beside Meetings
      and Tex, in the rail's order (Dev, 2026-11-23). `vault` is only handed
      down on a phone, inside a workspace (`vault/route.ts`).
    */
    ...(vault !== undefined ? [{ id: "vault", label: "Vault", leading: glyph("key"), testID: "switcher-vault" }] : []),
    // Mail, which a pointer layout opens from under the map on the right rail (the owner's boards, 2026-11-25).
    ...(phone && mail !== undefined ? [{ id: "mail", label: "Agent Mail", leading: glyph("robot"), testID: "switcher-mail" }] : []),
    ...(phone && org !== undefined ? [{ id: "org", label: "Organization", leading: glyph("people"), testID: "switcher-org" }] : []),
    /*
      The phone's Folders page lost its Trash and Chaos lines to board 2 of
      meeting-2026-10-17/phone-inbox (Dev2: "EXACTLY like the mockups"), so
      they are here, behind the @name line they open from on Inbox. A
      pointer layout's tree lost its Trash row too (Dev2, 2026-10-18), so the
      card behind your name is where Trash is there as well.
    */
    ...(chaos === null
      ? []
      : [{
          id: "chaos",
          // The phone's sheet puts the score where a value goes, at the right.
          label: phone ? "Chaos" : chaos,
          ...(phone && chaosResult !== null
            ? { detail: `${shownScore(chaosResult.score)} · ${chaosResult.word ?? chaosWord(chaosResult.score)}` }
            : {}),
          leading: glyph("sparkle"),
          testID: "switcher-chaos",
        }]),
    // Light and dark live in Settings › Appearance on every width (the approved mock has no row for it here).
    ...(onInviteFriends
      ? [{ id: "invite", label: "Invite friends", detail: inviteDetail, leading: glyph("mail"), testID: "switcher-invite" }]
      : []),
    /*
      Signed in only — `onSignOut` is the card's own word for that — and only
      where this build can send a report at all. Every layout: the pointer top
      bar's bug button went (Dev2, 2026-11-19), so this row is the way to it.
    */
    ...(onSignOut && canReport
      ? [{ id: "feedback", label: "Send feedback", leading: glyph("bug"), testID: "switcher-feedback" }]
      : []),
    // A pointer layout's file list ends with Trash (PR 677, the approved mock); the phone's card keeps it.
    ...(phoneNamed && trash !== undefined
      ? [{ id: "trash", label: "Trash", leading: glyph("trash"), testID: "switcher-trash" }]
      : []),
    ...(whatsNew
      ? [{
          id: "whatsnew",
          label: "What's new",
          detail: `week ${whatsNew.week}`,
          accessibilityLabel: whatsNew.unread ? `What's new, week ${whatsNew.week}, unread` : undefined,
          // Bold while the week is unread.
          badge: whatsNew.unread,
          leading: glyph("sparkle"),
          testID: "switcher-whats-new",
        }]
      : []),
  ];

  const exits: AccountCardRow[] = [
    ...(onLeaveContext
      ? [{ id: "leave", label: `Leave ${label}`, danger: true, testID: "switcher-leave" }]
      : []),
    ...(onOpenApp
      ? [{ id: "app", label: "Open your workspaces", testID: "switcher-open-app" }]
      : []),
    ...(onSignIn
      ? [{ id: "signin", label: "Sign in or join", testID: "switcher-sign-in" }]
      : []),
    /*
      "Create workspace", which is what the homepage's own link says ("create a
      workspace") and what signing up actually makes — the phone artboards'
      word (2026-09-27). The testID is unchanged.
    */
    ...(onCreateAccount
      ? [{ id: "signup", label: "Create workspace", leading: glyph("plus"), testID: "switcher-create-account" }]
      : []),
    // Plain text2 like the rest of the quiet group, not red (guide section 4).
    ...(onSignOut
      ? [{ id: "signout", label: "Sign out", leading: glyph("signOut"), testID: "switcher-sign-out" }]
      : []),
  ];

  // One quiet group under one hairline, as the mock draws it, on every width.
  const sections: AccountCardSection[] = [
    { key: "workspaces", rows: workspaces },
    { key: "places", rows: [...places, ...exits], quiet: true },
  ];

  const close = () => {
    setAnchor(null);
    shared?.onMenu?.(false);
  };

  const open = (event: GestureResponderEvent) => {
    shared?.onMenu?.(true);
    /*
      Opened at the press point at once, then moved onto the button's own box.
      `measureInWindow` answers asynchronously on the web, and a card that
      waited for it would be a press that visibly did nothing for a frame.
    */
    const { pageX, pageY } = event.nativeEvent;
    setAnchor({ x: pageX, y: pageY, width: 0, height: 0 });
    triggerRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor((was) => (was === null ? was : { x, y, width, height }));
    });
  };

  const select = (id: string) => {
    close();
    if (id.startsWith("ctx:")) onOpenContext(id.slice(4));
    else if (id === "meetings") onOpenMeetings?.();
    else if (id === "tex") onOpenTex?.();
    else if (id === "claim") onClaimContext?.();
    else if (id === "new") onNewWorkspace?.();
    else if (id === "settings") onOpenSettings?.();
    else if (id === "hosting") onOpenHosting?.();
    else if (id === "trash") trash?.openTrash();
    else if (id === "mail") mail?.openMail();
    else if (id === "org") org?.openOrg();
    else if (id === "vault") vault?.openVault();
    else if (id === "chaos") chaosView?.openPanel("sheet");
    else if (id === "invite") onInviteFriends?.();
    else if (id === "leave") onLeaveContext?.();
    else if (id === "signout") onSignOut?.();
    else if (id === "feedback") openFeedback("menu");
    else if (id === "signin") onSignIn?.();
    else if (id === "signup") onCreateAccount?.();
    else if (id === "app") onOpenApp?.();
    else if (id === "whatsnew") whatsNew?.onOpen();
    else if (id === "shared") shared?.onOpen();
  };

  if (trigger === "phone") {
    /*
      A visitor who is not signed in: the slot says what it offers. This is
      the one call to action the phone's top bar carries, and it is in the
      account slot rather than beside the note's own buttons — the owner's
      rule that the top bar has no call to action of its own (websites.md).
    */
    const signedOut = onSignIn !== undefined;
    const named = phoneNamed && current !== undefined;
    return (
      <>
        <View ref={triggerRef} collapsable={false}>
        <PressRow
          accessibilityLabel={
            signedOut
              ? "Sign in or join"
              : `${current !== undefined ? `${atName(current.slug)} — workspaces and account` : `${data.viewer.name} — account menu`}${elsewhere ? ", another workspace has changed" : ""}${
                  whatsNew?.unread ? ", what's new is unread" : ""
                }${sharedNew ? ", something new in @shared" : ""}`
          }
          onPress={open}
          radius={radii.pill}
          style={signedOut ? styles.signInTarget : named ? [styles.phoneNamedTarget, phoneFoot !== undefined && styles.footTarget] : styles.phoneTarget}
          hoverStyle={styles.hover}
          ariaHasPopup="menu"
          ariaExpanded={anchor !== null}
          testID="account-menu"
        >
          {signedOut ? (
            <View style={styles.signInPill} testID="account-sign-in-pill">
              <Text variant="rowTitle" style={styles.signInText}>
                Sign in
              </Text>
            </View>
          ) : (
            <View style={styles.markSlot}>
              {/*
                The workspace you are in, not your face (owner, 2026-10-01):
                the path row's workspace mark went with the path, and this is
                where it went. The sheet behind it is still the account's.
              */}
              {current !== undefined ? (
                <WorkspaceMark
                  label={atName(current.slug)}
                  tone={current.status}
                  icon={iconFor(current)}
                  size={phoneFoot !== undefined ? 32 : named ? 24 : PHONE_MARK}
                />
              ) : (
                <Avatar initial={data.viewer.initial} />
              )}
            </View>
          )}
          {!signedOut && named && phoneFoot !== undefined ? (
            <>
              <View style={styles.footWords}>
                <Text style={styles.phoneName} numberOfLines={1} testID="account-menu-name">
                  {current!.displayName ?? atName(current!.slug)}
                </Text>
                {footLine === "" ? null : <Text variant="meta" numberOfLines={1}>{footLine}</Text>}
              </View>
              <Icon name="chevronDown" size={16} color={colors.muted} />
            </>
          ) : !signedOut && named ? (
            <>
              <Text style={styles.phoneName} numberOfLines={1} testID="account-menu-name">
                {atName(current!.slug)}
              </Text>
              <Icon name="chevronDown" size={14} />
            </>
          ) : null}
        </PressRow>
        </View>
        {/* The same box as the pointer's, opened under its button: no bottom sheet (the approved mock, PR 661). */}
        {anchor === null ? null : (
          <AccountCard anchor={anchor} sections={sections} onSelect={select} onDismiss={close} touch />
        )}
      </>
    );
  }

  // Your face, then your handle over the workspace you are in, with no chevron or dot (the approved mock).
  const avatar = <Avatar initial={data.viewer.initial} size={trigger === "row" ? 24 : 18} />;

  return (
    <>
      <View ref={triggerRef} style={trigger === "row" ? styles.foot : null} testID="account-foot">
        <PressRow
          accessibilityLabel={`${data.viewer.name}, in ${label}: workspaces and account${
            elsewhere ? ", another workspace has changed" : ""
          }${whatsNew?.unread ? ", what's new is unread" : ""}${sharedNew ? ", something new in @shared" : ""}`}
          onPress={open}
          radius={radii.md}
          style={trigger === "row" ? styles.identity : styles.avatarOnly}
          hoverStyle={styles.hover}
          ariaHasPopup="menu"
          ariaExpanded={anchor !== null}
          testID="account-switcher"
        >
          {avatar}
          {trigger === "row" ? (
            <View style={styles.names}>
              <Text variant="rowTitle" numberOfLines={1}>
                {data.viewer.name}
              </Text>
              <Text variant="treeMeta" numberOfLines={1}>
                {label}
              </Text>
            </View>
          ) : null}
        </PressRow>
      </View>

      {anchor === null ? null : (
        <AccountCard
          anchor={anchor}
          sections={sections}
          onSelect={select}
          onDismiss={close}
        />
      )}
    </>
  );
}

/** The phone's top-left mark: the avatar's size, so the slot does not move. */
const PHONE_MARK = 28;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    /** A hairline above, and the panel's own surface: the bottom of the tree. */
    foot: {
      height: layout.accountFootHeight,
      justifyContent: "center",
      paddingHorizontal: space.x2,
      borderTopWidth: 1,
      borderTopColor: colors.line,
    },
    identity: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingHorizontal: space.x2,
      paddingVertical: space.x1,
    },
    names: { flex: 1, minWidth: 0, gap: 1 },
    avatarOnly: {
      width: 26,
      height: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    hover: { backgroundColor: colors.surface3 },
    /** The phone's avatar: a 26pt mark inside a 44pt target. */
    phoneTarget: {
      width: layout.minTouchTarget,
      height: layout.minTouchTarget,
      alignItems: "center",
      justifyContent: "center",
    },
    /** Inbox and Folders: the mark, the @name and ⌄, one 44pt-tall target. */
    phoneNamedTarget: {
      minHeight: layout.minTouchTarget,
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingRight: space.x2,
      maxWidth: 260,
    },
    phoneName: { flexShrink: 1, fontFamily: fonts.body, fontSize: touchType.body, fontWeight: "600", color: colors.text2 },
    footTarget: { minHeight: layout.phoneRow, maxWidth: "100%", gap: space.x3 },
    footWords: { flex: 1, minWidth: 0 },
    /** The visitor's pill, in the same slot, at the same touch height. */
    signInTarget: {
      minHeight: layout.minTouchTarget,
      justifyContent: "center",
    },
    signInPill: {
      paddingHorizontal: space.x3,
      paddingVertical: 6,
      borderRadius: radii.control,
      borderWidth: 1,
      borderColor: colors.lineStrong,
    },
    signInText: { fontWeight: "600" },
    markSlot: { position: "relative" },
    /** A workspace mark's square, so @shared's label lines up with theirs. */
  });
