import { useEffect, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useFrame } from "../app/AppFrame";
import { AsideStrip } from "../console/aside/AsideStrip";
import type { AsideTab } from "../console/aside/tabs";
import { space } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { AppFrameVisualFixture } from "./AppFrameVisualFixture";
import { BotPresencePage } from "./BotPresenceFixture";
import { SideBody } from "../console/aside/SideBody";
import { PageSideProvider, usePageSide } from "../console/aside/pageSide";
import { BotLookupsScope } from "../../../../packages/bots/screens/page/botHealth";
import { BotsFixturePage, useBotsFixtureHost } from "./BotsPageFixture";
import { ComputersPanelBody } from "./ComputersPanelFixture";
import { MembersFixture } from "./MembersFixture";
import { TexPageFixture } from "./TexPageFixture";
import { VaultPanelBody } from "./VaultPanelFixture";

/**
 * `/e2e-fixture?screen=rail-frame&at=…`: the right rail's panels and pages
 * drawn inside the real window (switcher, tree, strip), not floating on an
 * empty ground, so a review compares the whole window to the mock.
 *
 * - `vault`: a note open, the Vault panel beside it.
 * - `computers`: a note open, the Computers panel beside it (desktop only: a phone has no side panel).
 *   `&computers=empty|failed|states|long` draws its other states and `&open=<id>|add` starts with a row or Add open
 *   (`ComputersPanelFixture.tsx`).
 * - `bot`: the bots list as the page, one bot's panel beside it.
 * - `members`: the members page in the window.
 * - `bots`: the bots folder page in the window; a bot pressed opens in the real side panel (`&offline=1`, `&chats=seed`).
 * - `texpage`: the Tex page as the main area of the window.
 *
 * Everything is the fakes the single fixtures already use: no real names.
 */
const TABS: AsideTab[] = ["meetings", "tex", "computers", "vault", "area"];

function RailAside({ showing, children }: { showing: AsideTab; children: ReactNode }) {
  const frame = useFrame();
  const setFolded = frame.setAsideFolded;
  const styles = useThemedStyles(makeStyles);
  useEffect(() => {
    setFolded(false);
  }, [setFolded]);
  return (
    <View style={styles.row}>
      <View style={styles.panel} testID="aside-panel">
        <ScrollView contentContainerStyle={styles.body}>{children}</ScrollView>
      </View>
      <AsideStrip tabs={TABS} showing={showing} recording={false} open onUnfold={() => {}} onFold={() => {}} onSearch={() => {}} />
    </View>
  );
}

/** The Bots page with what it offers the right panel drawn there, as `AsidePanel` does. */
function BotsWindow({ phone }: { phone: boolean }) {
  const fixture = useBotsFixtureHost();
  const side = usePageSide();
  const styles = useThemedStyles(makeStyles);
  const page = (
    <Page>
      <BotsFixturePage {...fixture} />
    </Page>
  );
  if (phone) return <AppFrameVisualFixture fakeMeeting={false} main={page} />;
  return (
    <AppFrameVisualFixture
      panel
      fakeMeeting={false}
      main={page}
      aside={
        <View style={styles.row}>
          <View style={styles.live} testID="aside-panel">
            <BotLookupsScope lookups={fixture.lookups}>{side === null ? null : <SideBody>{side}</SideBody>}</BotLookupsScope>
          </View>
          <AsideStrip tabs={TABS} showing="area" recording={false} open onUnfold={() => {}} onFold={() => {}} onSearch={() => {}} />
        </View>
      }
    />
  );
}

function Page({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  // A phone floats its face and note buttons over the top of the window: the page starts below them, as a note does.
  return <View style={[styles.main, width < 700 && styles.phoneTop]}>{children}</View>;
}

export function RailFrameFixture({ at, computers, open }: { at?: string; /** The Computers panel's state and what starts open, for `at=computers`. */ computers?: string; open?: string }) {
  const { width } = useWindowDimensions();
  const phone = width < 700;
  if (at === "texpage")
    return (
      <AppFrameVisualFixture
        fakeMeeting={false}
        main={
          <Page>
            <TexPageFixture params={{}} />
          </Page>
        }
      />
    );
  if (at === "members")
    return (
      <AppFrameVisualFixture
        fakeMeeting={false}
        main={
          <Page>
            <MembersFixture asCoOwner={false} />
          </Page>
        }
      />
    );
  if (at === "bots")
    return (
      <PageSideProvider>
        <BotsWindow phone={phone} />
      </PageSideProvider>
    );
  if (at === "bot") {
    const panel = <BotPresencePage only="bots/ada/ledger" />;
    // A phone has no room beside the list: the bot's page is the window.
    if (phone)
      return (
        <AppFrameVisualFixture
          fakeMeeting={false}
          main={
            <Page>
              <ScrollView>{panel}</ScrollView>
            </Page>
          }
        />
      );
    return (
      <AppFrameVisualFixture
        panel
        fakeMeeting={false}
        main={
          <Page>
            <ScrollView contentContainerStyle={{ padding: 32 }}>
              <BotPresencePage />
            </ScrollView>
          </Page>
        }
        aside={<RailAside showing="area">{panel}</RailAside>}
      />
    );
  }
  if (at === "computers")
    return (
      <AppFrameVisualFixture
        panel
        fakeMeeting={false}
        aside={
          <RailAside showing="computers">
            <ComputersPanelBody {...(computers === undefined ? {} : { state: computers })} {...(open === undefined ? {} : { open })} />
          </RailAside>
        }
      />
    );
  // The vault: a phone opens it as its own page, so it is the window there.
  if (phone)
    return (
      <AppFrameVisualFixture
        fakeMeeting={false}
        main={
          <Page>
            <ScrollView contentContainerStyle={{ padding: 16 }}>
              <VaultPanelBody />
            </ScrollView>
          </Page>
        }
      />
    );
  return (
    <AppFrameVisualFixture
      panel
      fakeMeeting={false}
      aside={
        <RailAside showing="vault">
          <VaultPanelBody />
        </RailAside>
      }
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flex: 1, minWidth: 0, flexDirection: "row" },
    panel: { flex: 1, minWidth: 0, backgroundColor: colors.chromeSurface },
    live: { flex: 1, minWidth: 0, paddingTop: space.x2 },
    body: { paddingHorizontal: 14, paddingVertical: 18 },
    main: { flex: 1, minWidth: 0, minHeight: 0 },
    phoneTop: { paddingTop: 72 },
  });
