import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { BotRunRows } from "../console/files/folderPage/areas/BotRunRows";
import { runOrderOf, type ProviderId, type RunOrder } from "../console/files/folderPage/areas/runOrder";
import type { BotRunIO } from "../console/files/folderPage/areas/useBotRunIO";
import type { FreshControl } from "../console/files/folderPage/areas/WorkspaceRow";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";

/**
 * `screen=bot-run-order`: the Run order row (SUPA-359) in each state its mock draws, so it can be shot and pressed
 * without a bot: saved, no backups, the bot's own sign-in with no line on its card, only shared logins, a backup with
 * no login, none in the environment, loading, couldn't load, a save that fails, one refused as stale, and somebody
 * else's bot. `case=<id>` draws one alone. Answers are made up here in the gateway's shape; nothing reaches a runner.
 */
const RUN: RunSettings = { runsOn: "cloudflare", harness: "claude-code", model: "claude-sonnet-5-5", billing: "subscription", plan: null, dailyLimit: 300, batchMinutes: 10, helperLimit: 6, warmMinutes: 0, system: "runner", onlyMyComputers: false, computer: "any" };
const FRESH = { fresh: "no", freshProblem: null, startFresh: () => {}, undoFresh: () => {} } as unknown as FreshControl;
const ALL = { claude: ["Claude", "2 shared logins"], codex: ["Codex", "1 shared login"], google: ["Google", "1 shared login"] } as const;

const row = (id: ProviderId, position: number | null, words: string = ALL[id][1]) => ({ id, name: ALL[id][0], words, position });
function answer(backups: readonly ProviderId[], more: Record<string, unknown> = {}): RunOrder {
  return runOrderOf({
    on: true, mine: true, revision: `r-${backups.join("-")}`, main: row("claude", 1), backups: backups.map((id, index) => row(id, index + 2)),
    available: (["codex", "google"] as const).filter((id) => !backups.includes(id)).map((id) => row(id, null)), drops: [], sharing: true, environment: "bot-dev", sharedLogins: 4, harnessChanges: true, ...more,
  })!;
}

const refuse = (error: string, stale = false) => async () => ({ error, ...(stale ? { stale } : {}) });
const accept: NonNullable<BotRunIO["saveOrder"]> = async (_bot, backups) => ({ order: answer(backups) });
const CASES: [string, string, NonNullable<BotRunIO["order"]>, NonNullable<BotRunIO["saveOrder"]>][] = [
  ["saved", "Saved: nothing changed yet", async () => answer(["codex", "google"]), accept],
  ["none", "No backups chosen", async () => answer([], { available: [row("codex", null)] }), accept],
  ["own", "Its own sign-in and no fallbacks line", async () => answer([], { main: row("claude", 1, "this bot's own sign-in"), available: [], sharing: false }), accept],
  ["shared-only", "Only shared logins: Harness can't change it yet", async () => answer(["codex"], { harnessChanges: false }), accept],
  ["drops", "A backup with no login", async () => answer(["codex"], { available: [], drops: [{ id: "google", name: "Google" }] }), accept],
  ["empty", "No logins in the environment", async () => answer([], { main: row("claude", null, "no login in bot-dev"), available: [], sharedLogins: 0 }), accept],
  ["loading", "Loading", () => new Promise(() => {}), accept],
  ["failed", "Couldn’t load", refuse("Couldn’t load logins. Try again."), accept],
  ["save-fails", "Save failed: edits are kept", async () => answer(["codex", "google"]), refuse("Couldn’t save.")],
  ["stale", "Changed by someone else meanwhile", async () => answer(["codex", "google"]), refuse("This bot’s setup changed since you opened it. Reload to see it now.", true)],
  ["other", "Somebody else’s bot", async () => runOrderOf({ on: true, mine: false, names: [{ id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }] })!, accept],
];

export function BotRunOrderFixture({ only }: { only?: string }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const cases = CASES.filter(([id]) => only === undefined || id === only);
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={[styles.grid, { padding: width < 700 ? 16 : 32, gap: width < 700 ? 24 : 40 }]}>
      {cases.map(([id, title, order, saveOrder]) => (
        <View key={id} style={styles.case} testID={`bot-run-order-case-${id}`}>
          <Text variant="treeMeta">{title}</Text>
          <BotRunRows
            slug={`fixture-${id}`}
            run={RUN}
            environment="bot-dev"
            sealedKey={{ saved: false, billing: null, ends: null }}
            io={{ order, saveOrder } as unknown as BotRunIO}
            write={async () => null}
            onSealed={() => {}}
            environments={[]}
            workspace={undefined}
            fresh={FRESH}
            only={["harness", "order", "model"]}
            ask={OPEN}
            readOnly={id === "other"}
            runOrder
          />
        </View>
      ))}
    </ScrollView>
  );
}

// Every case starts with the row open.
const OPEN = { row: "order", n: 1 } as const;
const styles = StyleSheet.create({ page: { flex: 1 }, grid: { flexDirection: "row", flexWrap: "wrap" }, case: { width: 400, maxWidth: "100%", gap: 4 } });
