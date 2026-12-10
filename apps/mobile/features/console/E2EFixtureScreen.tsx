import { useCallback, useEffect, useState, useMemo } from "react";
import { useFollowedAnchor } from "./followedAnchor";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { AccountBlock } from "./AccountBlock";
import { SwitcherMenu } from "./SwitcherMenu";
import { BrowsePane } from "./panes/BrowsePane";
import { ConsoleNavProvider, type ConsoleNav } from "./ConsoleNavContext";
import { PhoneBack } from "./home/PhoneBack";
import { goToLevel, phoneBackLevels } from "./home/phoneBack";
import { useHomeView } from "./home/homeView";
import { usePreviousPage } from "./home/phoneHistory";
import type { CheckoutOutcome } from "@context/shared";
import { SettingsOverlay } from "./settings/SettingsOverlay";
import {
  DEFAULT_ACCOUNT_SETTINGS_SECTION,
  DEFAULT_SETTINGS_SECTION,
  type SettingsSectionKey,
} from "./settings/sections";
import { densityFor } from "../app/frame";
import { space } from "../design/tokens";
import { atName } from "./format";
import { selectedContext, type ConsoleData } from "./types";
import { useE2EFixtureConsoleData } from "./e2eFixtureData";
import { useTrashedFixture } from "../e2e/trashedFixture";
import { entryAt } from "./files/tree";
import { anchorFromQuery, noteFromQuery } from "./nav";
import { VoiceHostProvider, type VoiceHost } from "../voice/VoiceHost";
import type { VoicePage } from "../voice/VoiceButton";

/**
 * The real phone console — `BrowsePane`, with the product's ‹ back button
 * above it on a phone — on the fixture data `apps/mobile/e2e/webkit` drives.
 *
 * **Not `ConsoleShell`.** That component is `Landing.tsx`'s marketing
 * mockup — a fake window with its own rail, used only so the landing page can
 * show "the real console components running on demo data" beside a hero.
 *
 * The real supplier is `app/(app)/console/_layout.tsx`. Its phone top-left is
 * `consoleAccountSlot`: ‹ back on any page below Home (owner, 2026-10-01),
 * which this draws from the same `phoneBackLevels` and `PhoneBack`, and the
 * workspace's mark on Home — the real `SwitcherMenu` phone trigger, which is
 * how a phone reaches its other workspaces now that the path row's context
 * strip is gone. Going Home calls `files.deselect()` directly, which is what
 * the product's navigation does to this browser's state.
 *
 * `AppFrame`'s bottom toolbar is not part of this: none of the WebKit cases
 * presses it, and pulling in `AppFrame`, `EditorRegion` and `useTabs` would
 * mean reproducing `(app)/console/_layout.tsx`'s tab strip and keyboard scope
 * for no case that exercises them. If a future case needs the toolbar, it
 * belongs here rather than as a second fixture.
 *
 * ## The pointer layout's switcher **is** part of this, and leaving it out was a hole
 *
 * It used to be on that list, on the same argument, and the argument was
 * wrong — not about effort but about what this screen is. Measured in a
 * browser: at 1440×900 this fixture answered three `[role=button]` elements in
 * the whole console — an avatar, one breadcrumb crumb, and the save pill —
 * while the same fixture at 390×844 drew `@kim` and `@town-choir` above the
 * path (a phone reaches them from Home's workspace mark now). A person could not reach another context on the larger screen at all.
 *
 * That is not what the product does. `BrowsePane` draws `NavBand` at compact
 * only, because at medium and wide the contexts are the title bar's —
 * one switcher per density, never two, which `features/app/frame.ts` argues at
 * length. A fixture that mounts the compact half and not the pointer half is
 * therefore not "the console minus a region nobody presses": above 880pt it is
 * a console with no navigation, and it reports a defect the product does not
 * have.
 *
 * So the density decision is taken here the way the product takes it —
 * `densityFor`, not a width literal — and the pointer half is the real
 * `SwitcherMenu`. **It used to be the real `ConsoleRail`, in a plain `View` at
 * `layout.railWidth`**, and that column is gone from the product: the rail
 * folded into the menu under the name in the title bar
 * (`docs/decisions/app-and-console.md`). What is still not reproduced is
 * `AppFrame` itself.
 *
 * The account block stays in the corner at every density now, because there is
 * no rail for it to be the foot of. `settings.spec.ts`'s pointer case goes
 * through `switcher-settings` in that menu, which is the control the product
 * actually has there.
 *
 * ## Settings, without a URL
 *
 * `SettingsOverlay` had no browser-reachable surface anywhere in this
 * repository until it was wired here, and the bill for that arrived as
 * defects that passed a fully green suite: `rowTouch` carrying a
 * `justifyContent: "center"` that centred every label in the phone's list,
 * a temporal dead zone that crashed the overlay behind an error boundary
 * with typecheck clean, and a panel that was a heading over an empty page.
 * `BrowsePane`'s own `onOpenSettings` could not close that gap — it is
 * behind a "Connect a bucket" button drawn only while a context has *no*
 * bucket, and every context in the demo data has one — so the way in here is
 * the same one a phone actually has: `AccountBlock`'s gear, the control
 * `__tests__/accountSettingsControl.test.ts` exists to keep on screen,
 * mounted from `AccountBlock` rather than reproduced.
 *
 * The section is component state where `app/(app)/console/_layout.tsx` reads
 * it out of `?settings=` and writes it with `router.setParams`. That is the
 * same substitution the rest of this file makes: `onSelect` keeps what the
 * navigation *does* — which section is drawn — and `onDismiss` keeps what
 * dropping the query parameter does, without pretending there is a URL.
 * `onSwitchContext` is the real route's `settingsHref(slug, section)` minus
 * its href: the context changes and the open section does not, because
 * switching contexts inside settings must not also change the subject.
 *
 * Two of the overlay's props are absent rather than stubbed, for the reason
 * their own doc comments give: `onOpenInvitation` would be a navigation with
 * no router behind it here, and `onSignOut` has no session to end. Each is
 * optional and each is drawn as nothing when omitted — a
 * button that cannot do what it says is the control `ClientRow`'s Revoke
 * comment refuses to draw. `AccountBlock`'s own sign-out is not optional, so
 * it is the one inert press on this screen (`onSelect={() => {}}` above is
 * the same bargain); no case presses it.
 */
export function E2EFixtureScreen({
  returned = null,
  note = null,
  trashed = false,
}: {
  /** What a return from Stripe said, read by the route and handed down. */
  returned?: CheckoutOutcome | null;
  /**
   * `?note=<path>#<anchor>`, read the way the real route reads it
   * (`noteFromQuery`/`anchorFromQuery`): the note opened on arrival, and the
   * message a channel-day scrolls to — `commsInbox.spec.ts`'s anchor case.
   */
  note?: string | null;
  /** `?trashed=1`: the open note drawn as moved to the trash (`trashedFixture.ts`). */
  trashed?: boolean;
} = {}) {
  const data = useTrashedFixture(useE2EFixtureConsoleData(), trashed);
  const notePath = noteFromQuery(note ?? undefined);
  const anchor = anchorFromQuery(note ?? undefined);
  const select = data.files.select;
  useEffect(() => {
    if (notePath !== null) select(notePath);
    // On arrival only, as a URL is read once; `select` is stable per fixture.
  }, [notePath]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = selectedContext(data);
  /**
   * Following a link, and a history with nowhere to go.
   *
   * Without a provider here `BrowsePane` hands the editor no `onOpenLink` at
   * all, and the editor then draws links as plain text rather than as a
   * control that does nothing — so this screen would silently lose the one
   * construct the WebKit suite's link cases are about. That is this
   * repository's own recurring failure (a route with no way in) arriving
   * through a context default, which is why it is wired rather than left.
   *
   * `follow` is `select`, because this screen has no tab strip: it reproduces
   * the *phone* console, where a followed link takes the pane. The two steps
   * are drawn by the bottom bar over `history.ts`, which belongs to the real
   * console layout — so they are honestly unavailable here rather than
   * simulated, and at compact density the breadcrumb draws neither anyway.
   */
  const open = useCallback(
    (path: string) => {
      data.files.select(path);
    },
    [data.files],
  );
  const { follow, followed } = useFollowedAnchor(open, data.files);
  const nav = useMemo<ConsoleNav>(
    () => ({
      follow,
      followed,
      back: () => {},
      forward: () => {},
      canBack: false,
      canForward: false,
    }),
    [follow, followed],
  );
  const [settings, setSettings] = useState<SettingsSectionKey | null>(null);
  // Opened plainly (no section named), as the real route's `?settings=home`: it starts on the list.
  const [settingsHome, setSettingsHome] = useState(false);
  /*
    The density, decided the way the product decides it — `densityFor`, not a
    width literal.

    It used to ask `regionsFor` which *rail* this width got, because the answer
    the screen needed was `full` at wide and `icons` at medium. There is no
    rail at any density now, so the only question left is the one `densityFor`
    answers: a phone puts its navigation in `NavBand` inside the scroller, and
    a pointer layout puts it in the switcher at the top.
  */
  const phone = densityFor(useWindowDimensions().width) === "compact";

  /*
    The microphone over the note, wired exactly as `(app)/console/_layout.tsx`
    wires it — the same copied-from-the-real-layout rule this file already
    follows for `NavBandProvider`.

    It is here rather than left out because `useVoiceHost()` answers `null`
    where nobody provides one, so without this the fixture would render the
    console *minus* the one control `voice.spec.ts` exists to drive, and the
    suite would be green against a screen that is not the product.

    `onRecordMeeting` does nothing: there is no signed-in session here for
    `useMeetingFlow` to resolve a destination against, exactly as
    `onSelect`/`onOpen` do nothing above. The sheet's meeting row is still
    pressable, which is what the case about the handoff asserts.
  */
  // The phone's ‹ back, as `consoleAccountSlot` draws it in the product's top bar.
  const homeView = useHomeView();
  const previous = usePreviousPage();
  const levels = phone ? phoneBackLevels(data.files.selectedPath, false, homeView, false, previous) : [];

  const voiceHost: VoiceHost = {
    page: fixtureVoicePage(data.files, current),
    onRecordMeeting: () => {},
  };

  /*
    Slug in, id out — the resolution `Landing.tsx` and the console layout both
    run against a route before touching `selectContext`, which takes a
    *context id*. The two are the same string for `@ada` and `@kim` and are
    not for `@town-choir` (id `pw`), so passing a slug straight through
    silently failed to switch to exactly the context whose binding is the
    unhealthy one — the row the settings list draws an amber dot beside.
  */
  const openContext = (slug: string) => {
    const match = data.contexts.find((context) => context.slug === slug);
    if (match !== undefined) data.selectContext(match.id);
  };

  /*
    Which section a press lands on, from the console layout: a context's own
    Overview where there is a context, and an account section where there is
    not — there is no note in the URL to preserve off a context, and the
    account scope is what somebody with nothing selected can act on.
  */
  const openSettings = (section?: SettingsSectionKey) => {
    setSettingsHome(section === undefined);
    setSettings(
      // A named section wins, exactly as the real route's `setParams` lets it:
      // Browse's "Connect a bucket" asks for `storage`, and a fixture that
      // dropped the argument would hide the one thing that button does.
      section ??
        (current === null ? DEFAULT_ACCOUNT_SETTINGS_SECTION : DEFAULT_SETTINGS_SECTION),
    );
  };

  return (
    <View style={{ flex: 1 }}>
      {/*
        The switcher above the pane on a pointer layout, and the navigation
        band inside the scroller on a phone — `densityFor`'s answer, drawn.

        **One of the two, never both**, which is the half of this that used to
        be wrong rather than merely missing. This screen drew `AccountBlock`'s
        `compact` form "at every width", because neither of the containers the
        real console puts the block in existed here: no phone top bar, no rail.

        The rail is gone from the product, so the pointer half is the real
        `SwitcherMenu` — the account button — in a strip at the bottom left,
        standing in for the foot of the file tree where the product puts it, and
        the corner below draws the compact account block only where the product
        does — a phone. Two of the one always-visible settings control on one
        screen would be the duplication this file's header refuses.

        What that costs is one press: `compact` merged its gear into the
        avatar's disclosure menu (see `AccountBlock`: "the corner used to be
        two controls, and one of them signed you out on one press"), so a phone
        reaches Settings through "Settings…" in that menu and a pointer layout
        reaches it through `switcher-settings` in the switcher's. That is the
        product's own shape, and `settings.spec.ts` presses whichever the
        viewport it runs at actually has.
      */}
      <View style={styles.frame}>
        <View style={styles.main}>
          {/*
            The phone's account corner, and **only** the phone's: at a pointer
            density Settings and sign-out are in the switcher above, and
            drawing the block here as well would put two of the one
            always-visible settings control on one screen.
          */}
          {phone ? (
            <View style={styles.account}>
              {/*
                The product's top-left on a page below Home: ‹ back, naming the
                page above (`consoleAccountSlot`).
              */}
              {levels.length === 0 ? (
                /*
                  Home's top-left is the workspace's own mark, the product's
                  phone trigger (`consoleAccountSlot`): the way to every other
                  workspace on a phone.
                */
                <SwitcherMenu
                  data={data}
                  label={current === null ? "Your context" : atName(current.slug)}
                  trigger="phone"
                  phoneNamed={(data.files.selectedPath ?? "") === ""}
                  onOpenContext={openContext}
                  onOpenSettings={openSettings}
                  onNewWorkspace={() => {}}
                  onInviteFriends={() => {}}
                  inviteDetail="3 left"
                  shared={{ unseen: 0, onOpen: () => {} }}
                  onSignOut={() => {}}
                />
              ) : (
                <PhoneBack
                  levels={levels}
                  onGo={(target) => goToLevel(target, data.files)}
                />
              )}
              <View style={styles.accountSpacer} />
              <AccountBlock
                name={data.viewer.name}
                initial={data.viewer.initial}
                compact
                touch
                onOpenSettings={openSettings}
                onSignOut={() => {}}
              />
            </View>
          ) : null}
            {settings !== null && !phone ? (
              /* Settings as a page where the note is, as `ConsoleFrame` draws it at pointer widths. */
              <SettingsOverlay
                data={data}
                inline
                section={settings}
                returned={returned}
                startOnList={settingsHome}
                onSelect={setSettings}
                onSwitchContext={openContext}
                onDismiss={() => setSettings(null)}
              />
            ) : (
            <VoiceHostProvider value={voiceHost}>
            <ConsoleNavProvider value={nav}>
            <BrowsePane
              data={data}
              onOpenSettings={openSettings}
              anchor={anchor}
            />
            </ConsoleNavProvider>
            </VoiceHostProvider>
            )}
        </View>
        {phone ? null : (
          <View style={styles.accountFoot}>
            <SwitcherMenu
              data={data}
              label={current === null ? "Your context" : atName(current.slug)}
              /*
                Only a context row can go anywhere from here. The menu's other
                entries are optional props this screen does not pass —
                Meetings, Claim, New workspace are all navigations out of the
                console, and there is no router behind this fixture to take
                them. It is the same substitution the rest of this file makes:
                keep what the navigation *does* to this browser's state.
              */
              onOpenContext={openContext}
              onOpenSettings={openSettings}
              // The rows the real card carries, so a shot shows the whole menu (the approved mock).
              onNewWorkspace={() => {}}
              onInviteFriends={() => {}}
              inviteDetail="3 left"
              onSignOut={() => {}}
            />
          </View>
        )}
      </View>

      {settings === null || !phone ? null : (
        <SettingsOverlay
          data={data}
          section={settings}
          /*
            The one thing this screen takes from a URL, and it takes it as a
            prop: `?checkout=done` is how somebody comes back from Stripe, and
            the state it produces — paid, webhook not yet applied — is on no
            browser-reachable screen otherwise. `settings.spec.ts` drives it.
          */
          returned={returned}
          startOnList={settingsHome}
          onSelect={setSettings}
          onSwitchContext={openContext}
          onDismiss={() => setSettings(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  account: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.x3 },
  accountSpacer: { flex: 1 },
  /** The pane above the account button, which is the whole of what `AppFrame` does here. */
  frame: { flex: 1, flexDirection: "column", minHeight: 0 },
  /**
   * Where the product draws the account button: the bottom left, at a file
   * tree's width. The button draws its own interior either way.
   */
  accountFoot: { width: 260 },
  /** `minWidth: 0`, so a long note cannot push the pane off the screen. */
  main: { flex: 1, minWidth: 0 },
});

/**
 * The fixture's `VoicePage`, exported so it can be checked without an editor.
 *
 * It is a function rather than four lines inside the component because the
 * sheet's audience sentence is decided entirely by what this returns, and the
 * button it feeds only mounts when a live editor is on screen — which jsdom
 * does not give. Inline, the one field that decides who the sheet names could
 * only be checked by a browser, and `fixtureVoiceAudience.test.ts` says what
 * that cost when it went missing.
 */
export function fixtureVoicePage(
  files: ConsoleData["files"],
  context: VoicePage["context"],
): VoicePage {
  const path = files.selectedPath;
  const entry = path === null ? null : entryAt(files.listings, path, files.editor);
  return {
    context,
    notePath: entry?.kind === "file" ? entry.path : null,
    writable: entry !== null && !entry.readOnly,
    /*
      The note's own visibility, carried the same way the real layout carries
      it. Leaving it out is not a neutral omission: the sheet answers "who can
      hear this" from this field, and the fixture's default note is a `team`
      one, so a fixture that declines to say would have the sheet say the
      guarded thing about a note the whole demo workspace reads.
    */
    noteVisibility: entry?.kind === "file" ? entry.visibility : undefined,
  };
}
