import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { BotsPage } from "../../../../packages/bots/screens/page/BotsPage";
import type { RoutineState } from "../console/files/folderPage/routineState";
import type { HookRow } from "../../../../packages/bots/screens/page/PanelBotHook";
import type { Face } from "../console/files/folderPage/Glyphs";
import type { ListNote } from "../console/files/listBlock/model";
import { useColors } from "../design/theme";

/**
 * `screen=bot-presence`: bot cards and presence (agent mail v2, change 7). The bots list beside one bot's page, on cards
 * that state runtime, cadence and backup, with check-ins that make one bot online, one offline (three missed checks)
 * and one paused. `at=<slug>` picks the page drawn beside the list (`ledger` by default); `at=list` draws the list
 * alone, as a phone does. Nothing here reaches a gateway.
 */

const NOW = Date.now();
const MIN = 60_000;

const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: { agents: ["Ledger", "Tally", "Atlas", "Quill", "Scout"] } },
  { path: "bots/ada/ledger/about.md", properties: { holder: "Ledger", kind: "agent", bot: "claude", belongs_to: "@ada", reach: "mail", checks_every: "15 min", backup: "Tally" } },
  { path: "bots/ada/tally/about.md", properties: { holder: "Tally", kind: "agent", bot: "claude", belongs_to: "@ada", reach: "mail" } },
  { path: "bots/lin/atlas/about.md", properties: { holder: "Atlas", kind: "agent", bot: "grok", belongs_to: "@lin", reach: "webhook", backup: "Quill" } },
  { path: "bots/lin/quill/about.md", properties: { holder: "Quill", kind: "agent", bot: "muse", belongs_to: "@lin", reach: "mail", paused: "true" } },
  { path: "bots/lin/scout/about.md", properties: { holder: "Scout", kind: "agent", bot: "hermes", belongs_to: "@lin", reach: "mail", runtime: "runner", checks_every: "30", backup: "Ledger" } },
  { path: "areas/finance/about.md", properties: { owner: "Ledger" } },
  { path: "areas/devops/about.md", properties: { owner: "Tally" } },
  { path: "areas/growth/about.md", properties: { owner: "@lin", delegate: "Atlas" } },
];

const HOOKS: HookRow[] = [{ bot: "atlas", host: "bot.example.com", headerEnds: null, setByName: "lin", lastCallAt: NOW - 3 * MIN, lastCallOk: true, lastCallStatus: 200, canReplace: false }];

const STATE: RoutineState = {
  week: "2026-11-30",
  routines: [],
  usage: [],
  checks: [
    { bot: "ledger", at: NOW - 6 * MIN },
    { bot: "tally", at: NOW - 52 * MIN },
    { bot: "atlas", at: NOW - 2 * MIN },
    { bot: "quill", at: NOW - 3 * 24 * 60 * MIN },
    { bot: "scout", at: NOW - 20 * MIN },
  ],
  inbox: [{ bot: "tally", count: 3, unread: 3 }],
};

const faceOf = (who: string | null): Face => (who === null ? { kind: "nobody" } : who.startsWith("@") ? { kind: "person", name: who.slice(1) } : { kind: "bot", name: who, src: null });

/** One bots page on these fakes: the list, or with `only` one bot's panel. For `RailFrameFixture`. */
export function BotPresencePage({ only }: { only?: string }) {
  const { width } = useWindowDimensions();
  return (
    <BotsPage
      root="areas"
      {...(only === undefined ? {} : { only })}
      notes={NOTES}
      compact={width < 700}
      canEdit={false}
      me="@ada"
      faceOf={faceOf}
      label={(owner) => owner}
      chooseMany={async () => null}
      open={() => {}}
      hooks={HOOKS}
      routineState={STATE}
    />
  );
}

export function BotPresenceFixture({ at }: { at?: string }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const phone = width < 700;
  const page = (only?: string) => (
    <BotsPage
      root="areas"
      {...(only === undefined ? {} : { only })}
      notes={NOTES}
      compact={phone}
      canEdit={false}
      me="@ada"
      faceOf={faceOf}
      label={(owner) => owner}
      chooseMany={async () => null}
      open={() => {}}
      hooks={HOOKS}
      routineState={STATE}
    />
  );
  const slug = at ?? "ledger";
  const owner = slug === "atlas" || slug === "quill" || slug === "scout" ? "lin" : "ada";
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={{ padding: phone ? 16 : 48 }}>
      <View style={[styles.inner, !phone && styles.row]}>
        {phone && slug !== "list" ? null : <View style={styles.list}>{page()}</View>}
        {slug === "list" ? null : <View style={styles.panel}>{page(`bots/${owner}/${slug}`)}</View>}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  inner: { maxWidth: 1100, width: "100%", alignSelf: "center", gap: 32 },
  row: { flexDirection: "row", alignItems: "flex-start" },
  list: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  panel: { flexShrink: 0 },
});
