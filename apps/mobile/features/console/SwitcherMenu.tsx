import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { PressRow } from "../design/components/Button";
import { Icon } from "../design/components/Icon";
import { Menu } from "../design/components/Menu";
import { useMenuAnchor } from "../design/components/menuAnchor";
import type { Anchor } from "../design/components/popoverPlacement";
import { Text } from "../design/components/Text";
import { useColors, useScheme, useThemedStyles, type Colors } from "../design/theme";
import { setAppearance } from "../design/appearance";
import { fonts, layout, radii, space, touchType } from "../design/tokens";
import { useChaosView } from "../chaos/ChaosContext";
import { chaosWord, scoreShown, shownScore } from "../chaos/chaosModel";
import { openFeedback } from "../feedback/request";
import { useCanSendFeedback } from "../feedback/transport";
import { offerOwnContext } from "../onboarding/route";
import { Avatar } from "./AccountBlock";
import type { MenuItem } from "./files/menuItem";
import { atName } from "./format";
import { isOwnWorkspace, railGroup } from "./rail";
import { useTrashRoute } from "./trash/TrashRouteContext";
import { useMailRoute } from "./mailPage/MailRouteContext";
import { useVaultRoute } from "./vault/route";
import { selectedContext, type ConsoleData } from "./types";
import { useWorkspaceIcons } from "./useWorkspaceIcons";
import { WorkspaceMark } from "./WorkspaceMark";

/** One row of the account menu, as the lists below build them. */
interface AccountRow {
  id: string;
  label: string;
  /** Spoken instead of `label`, when the row says more than its words. */
  accessibilityLabel?: string;
  /** Quiet text at the right: "yours", "3 left", "week 12". */
  detail?: string;
  /** A workspace's mark, or an icon. */
  leading?: ReactNode;
  /** You are here: the workspace you are in, drawn over the blue highlighter swipe. */
  here?: boolean;
  danger?: boolean;
  /** Something new here: drawn in semibold. */
  badge?: boolean;
  testID: string;
}

/** The place buttons the phone's menu draws in its header, in this order. */
const SHEET_PLACES = ["settings", "meetings", "tex", "vault", "trash"] as const;

/** The phone's mark slot: a workspace mark's size, so every label starts on one edge. */
const SHEET_MARK = 28;

/** A glyph sized for the phone's slot, for rows that have no workspace mark. */
function SlotIcon({ children }: { children: ReactNode }) {
  return <View style={{ width: SHEET_MARK, height: SHEET_MARK, alignItems: "center", justifyContent: "center" }}>{children}</View>;
}

/** The shared Menu's row for one of the account rows. */
function itemFrom(row: AccountRow): MenuItem<string> {
  return {
    id: row.id,
    label: row.label,
    ...(row.accessibilityLabel === undefined ? {} : { accessibilityLabel: row.accessibilityLabel }),
    ...(row.detail === undefined ? {} : { value: row.detail }),
    ...(row.leading === undefined ? {} : { leading: row.leading }),
    ...(row.danger === true ? { danger: true } : {}),
    ...(row.here === true ? { here: true } : {}),
    ...(row.badge === true ? { strong: true } : {}),
    testID: row.testID,
  };
}

/** Rows in order, with a separator before the first row of each group that follows another. */
function groups(...sections: AccountRow[][]): MenuItem<string>[] {
  const out: MenuItem<string>[] = [];
  for (const rows of sections) {
    rows.forEach((row, index) => {
      out.push({ ...itemFrom(row), ...(index === 0 && out.length > 0 ? { separatorBefore: true } : {}) });
    });
  }
  return out;
}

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
 * ## Both layouts open the shared `Menu` from their button
 *
 * `trigger="phone"` is the top-left account slot of the phone shell (owner,
 * 2026-09-27, the phone artboards, screen 9): your avatar, or — for the
 * homepage's visitor — a "Sign in" pill in the same place. Pressing it opens
 * these rows as the shared `Menu` from that button (UI guide 3-components,
 * "Menu"; no bottom sheet): the four place buttons (Settings, Meetings, Tex,
 * Vault, Trash) in the menu's header, your workspaces, then the rest and Sign
 * out; for a visitor, Sign in and Create workspace. The current workspace is
 * drawn in semibold, with no tick, and so is one with something new in it
 * (UI guide 4, "The account menu").
 *
 * The pointer layout's `"row"` trigger opens the same `Menu` from its own rect.
 * It replaced two things that had forked: the phone's own `AccountBlock` menu
 * (Meetings, Settings, Sign out) and the chip row of workspaces above the path
 * (`ContextStrip`), since switching workspaces lives here now.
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
  shared?: { unseen: number; onOpen: () => void; /** You are on @shared: its row is ticked, no workspace's is. */ here?: boolean };
  /**
   * `"phone"`: the top-left account slot, opening the shared menu from it — see
   * the header. A visitor who is not signed in sees a "Sign in" pill there.
   */
  trigger?: "row" | "avatar" | "phone";
  /**
   * On the phone's two top pages, Inbox and Folders: the mark with the
   * workspace's @name and a ⌄ beside it, the line above the page's title
   * (board 1 of `meeting-2026-10-17/phone-inbox/`). Below them the slot is ‹.
   */
  phoneNamed?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const scheme = useScheme();
  const trash = useTrashRoute();
  const mail = useMailRoute();
  const vault = useVaultRoute();
  const chaosView = useChaosView();
  /*
    The button's rect, read when it is pressed: the shared `Menu` hangs from
    it (UI guide 3-components, "Menu"). Null while the menu is closed.
  */
  const button = useMenuAnchor();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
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
    Something moved in a workspace you are not looking at. It is drawn in
    semibold in the menu, and said in the trigger's name.
  */
  const elsewhere = group.contexts.some(
    (context) => context.hasNewActivity === true && context.slug !== current?.slug,
  );
  // Something new in @shared, or an unread week of What's new: said in the
  // trigger's name, and drawn as a semibold row in the menu. No dot.
  const sharedNew = (shared?.unseen ?? 0) > 0;

  const phone = trigger === "phone";
  /*
    The phone's sheet draws its marks in a 28pt slot and its glyphs at 19, so
    every label starts on one edge (Dev2, 2026-11-06); the pointer card keeps
    its 14pt glyphs. One list of rows either way, so only the size forks.
  */
  const glyph = (name: Parameters<typeof Icon>[0]["name"]) =>
    phone ? (
      <SlotIcon>
        <Icon name={name} size={19} />
      </SlotIcon>
    ) : (
      <Icon name={name} size={14} />
    );
  const workspaces: AccountRow[] = [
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
      accessibilityLabel:
        context.hasNewActivity && context.slug !== current?.slug
          ? `${atName(context.slug)}, which has changed`
          : undefined,
      /*
        `isOwnWorkspace` rather than `pinned`: `pinned` is the read-only demo
        workspace the control plane appends, and "yours" belongs on the
        personal workspace you own.
      */
      detail: isOwnWorkspace(context) ? "yours" : undefined,
      /*
        Where you are, and what has moved elsewhere, are both the name in
        semibold: no tick, no dot on the mark (UI guide 4).
      */
      leading: (
        <View style={styles.markSlot}>
          <WorkspaceMark
            label={atName(context.slug)}
            tone={context.status}
            icon={iconFor(context)}
            size={phone ? SHEET_MARK : undefined}
          />
        </View>
      ),
      here: context.slug === current?.slug && shared?.here !== true,
      badge: context.hasNewActivity === true && context.slug !== current?.slug,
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
          label: "@shared",
          // What's new's dot, and on a phone its "new": only while something is.
          accessibilityLabel: sharedNew ? `@shared, ${shared.unseen} new` : undefined,
          badge: sharedNew,
          here: shared.here === true,
          leading: (
            <View style={phone ? [styles.phoneSlot, styles.phoneSlotSolid] : styles.sharedMark}>
              <Icon name="tray" size={phone ? 16 : 14} />
            </View>
          ),
          testID: "switcher-shared",
        }]
      : []),
    ...(group.create && onNewWorkspace
      ? [{
          id: "new",
          label: "New workspace",
          leading: phone ? (
            <View style={[styles.phoneSlot, styles.phoneSlotDashed]}>
              <Icon name="plus" size={16} />
            </View>
          ) : (
            <Icon name="plus" size={14} />
          ),
          testID: "switcher-new",
        }]
      : []),
  ];

  const chaosResult = chaosView !== undefined && scoreShown(chaosView.result) ? chaosView.result : null;
  const chaos =
    phoneNamed && chaosResult !== null
      ? `Chaos ${shownScore(chaosResult.score)} · ${chaosResult.word ?? chaosWord(chaosResult.score)}`
      : null;

  const places: AccountRow[] = [
    /*
      Settings heads the group (Dev2, 2026-10-18): it is the row people come
      to this card for most.
    */
    ...(onOpenSettings
      ? [{ id: "settings", label: "Settings", leading: glyph("gear"), testID: "switcher-settings" }]
      : []),
    ...(onOpenMeetings
      ? [{ id: "meetings", label: "Meetings", leading: glyph("calendar"), testID: "switcher-meetings" }]
      : []),
    ...(onOpenTex && data.contexts.some(isOwnWorkspace)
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
    /*
      The phone's Folders page lost its Trash and Chaos lines to board 2 of
      meeting-2026-10-17/phone-inbox (Dev2: "EXACTLY like the mockups"), so
      they are here, behind the @name line they open from on Inbox. A
      pointer layout's tree lost its Trash row too (Dev2, 2026-10-18), so the
      card behind your name is where Trash is there as well.
    */
    ...((phoneNamed || !phone) && trash !== undefined
      ? [{ id: "trash", label: "Trash", leading: glyph("trash"), testID: "switcher-trash" }]
      : []),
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
    /*
      The quick way between light and dark (Dev2, 2026-10-14), for everyone
      including the homepage's visitor: it names the one you would switch to.
      Settings › Profile has the third choice, following the device. Phone
      only: a pointer layout has it as the sun in the top bar (Dev2,
      2026-10-18; `layout/topTrailing.tsx`), and one place is enough.
    */
    ...(phone
      ? [{
          id: "appearance",
          label: scheme === "dark" ? "Light mode" : "Dark mode",
          leading: glyph("sun"),
          testID: "switcher-appearance",
        }]
      : []),
    /*
      Signed in only — `onSignOut` is the card's own word for that — and only
      where this build can send a report at all. Every layout: the pointer top
      bar's bug button went (Dev2, 2026-11-19), so this row is the way to it.
    */
    ...(onSignOut && canReport
      ? [{ id: "feedback", label: "Send feedback", leading: glyph("bug"), testID: "switcher-feedback" }]
      : []),
    ...(onInviteFriends
      ? [{ id: "invite", label: "Invite friends", detail: inviteDetail, leading: glyph("mail"), testID: "switcher-invite" }]
      : []),
    ...(whatsNew
      ? [{
          id: "whatsnew",
          label: "What's new",
          detail: `week ${whatsNew.week}`,
          accessibilityLabel: whatsNew.unread ? `What's new, week ${whatsNew.week}, unread` : undefined,
          badge: whatsNew.unread,
          leading: glyph("sparkle"),
          testID: "switcher-whats-new",
        }]
      : []),
  ];

  const exits: AccountRow[] = [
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
    // Not red: UI guide 4 draws Sign out as a quiet row, last.
    ...(onSignOut
      ? [{ id: "signout", label: "Sign out", leading: glyph("signOut"), testID: "switcher-sign-out" }]
      : []),
  ];

  const open = () => button.measure(setAnchor);

  const select = (id: string) => {
    setAnchor(null);
    if (id.startsWith("ctx:")) onOpenContext(id.slice(4));
    else if (id === "meetings") onOpenMeetings?.();
    else if (id === "tex") onOpenTex?.();
    else if (id === "claim") onClaimContext?.();
    else if (id === "new") onNewWorkspace?.();
    else if (id === "settings") onOpenSettings?.();
    else if (id === "trash") trash?.openTrash();
    else if (id === "mail") mail?.openMail();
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
    else if (id === "appearance") void setAppearance(scheme === "dark" ? "light" : "dark");
  };

  /*
    The phone's place buttons are not rows, so they go in the menu's header;
    everything else is a row, in the order the card always had.
  */
  const placeRows = phone ? places.filter((row) => (SHEET_PLACES as readonly string[]).includes(row.id)) : [];
  const listed = phone ? [...places.filter((row) => !placeRows.includes(row)), ...exits] : [...places, ...exits];
  const items = groups(workspaces, listed);
  const header =
    placeRows.length === 0 ? undefined : (
      <View style={styles.places}>
        {placeRows.map((row) => (
          <PressRow
            key={row.id}
            accessibilityLabel={row.accessibilityLabel ?? row.label}
            onPress={() => select(row.id)}
            radius={radii.control}
            style={styles.place}
            hoverStyle={styles.placeHover}
            testID={row.testID}
          >
            {row.leading}
            <Text numberOfLines={1} style={styles.placeLabel}>
              {row.label}
            </Text>
          </PressRow>
        ))}
      </View>
    );

  const menu =
    anchor === null ? null : (
      <Menu
        anchor={anchor}
        title={data.viewer.name}
        items={items}
        {...(header === undefined ? {} : { header })}
        onSelect={select}
        onDismiss={() => setAnchor(null)}
      />
    );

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
        {/* The wrapper is what the menu hangs from: the button's own rect. */}
        <View ref={button.ref}>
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
            style={signedOut ? styles.signInTarget : named ? styles.phoneNamedTarget : styles.phoneTarget}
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
                  where it went. The menu behind it is the account's.
                */}
                {current !== undefined ? (
                  <WorkspaceMark
                    label={atName(current.slug)}
                    tone={current.status}
                    icon={iconFor(current)}
                    size={named ? 24 : PHONE_MARK}
                  />
                ) : (
                  <Avatar initial={data.viewer.initial} />
                )}
              </View>
            )}
            {!signedOut && named ? (
              <>
                <Text style={styles.phoneName} numberOfLines={1} testID="account-menu-name">
                  {atName(current!.slug)}
                </Text>
                <Icon name="chevronDown" size={14} color={colors.muted} />
              </>
            ) : null}
          </PressRow>
        </View>
        {menu}
      </>
    );
  }

  return (
    <>
      <View ref={button.ref} style={trigger === "row" ? styles.foot : null} testID="account-foot">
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
          <View style={styles.markSlot}>
            <Avatar initial={data.viewer.initial} size={trigger === "row" ? 28 : 18} />
          </View>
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
          {trigger === "row" ? (
            <Icon name="chevronUp" size={12} color={colors.chromeMuted} />
          ) : null}
        </PressRow>
      </View>

      {menu}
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
    /** The visitor's pill, in the same slot, at the same touch height. */
    signInTarget: {
      minHeight: layout.minTouchTarget,
      justifyContent: "center",
    },
    signInPill: {
      paddingHorizontal: space.x3,
      paddingVertical: 6,
      borderRadius: radii.pill,
      backgroundColor: colors.chrome,
      boxShadow: "0 2px 8px rgba(0,0,0,.08)",
    },
    signInText: { fontWeight: "600" },
    markSlot: { position: "relative" },
    /** On the phone's sheet: @shared and New workspace in a mark-sized square. */
    phoneSlot: {
      width: SHEET_MARK,
      height: SHEET_MARK,
      borderRadius: Math.round(SHEET_MARK * 0.28),
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderColor: colors.lineStrong,
    },
    phoneSlotSolid: { borderStyle: "solid" },
    phoneSlotDashed: { borderStyle: "dashed" },
    /** A workspace mark's square, so @shared's label lines up with theirs. */
    sharedMark: { width: 18, height: 18, alignItems: "center", justifyContent: "center" },
    /** The phone menu's header: the place buttons, a row of three or more across the top. */
    places: { flexDirection: "row", gap: space.x2, paddingHorizontal: space.x2, paddingBottom: space.x2 },
    place: {
      flex: 1,
      minWidth: 0,
      minHeight: 62,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: space.x1,
      borderRadius: radii.control,
      backgroundColor: colors.surface3,
    },
    placeHover: { backgroundColor: colors.chromePressed },
    placeLabel: { fontFamily: fonts.body, fontSize: touchType.meta, color: colors.text },
  });
