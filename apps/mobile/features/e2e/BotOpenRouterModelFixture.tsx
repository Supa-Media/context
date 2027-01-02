import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { BotRunRows } from "../../../../packages/bots/screens/page/BotRunRows";
import type { OpenRouterModel } from "../../../../packages/bots/screens/page/openRouterModels";
import type { BotRunIO } from "../console/botServer/useBotRunIO";
import type { FreshControl } from "../../../../packages/bots/screens/page/WorkspaceRow";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";

/**
 * `screen=bot-openrouter-model`: the Model row of a bot that pays with an OpenRouter key, in each state its mocks draw
 * (approved 2026-12-27), so it can be shot and pressed without a bot: the list, a picked model whose host may keep
 * notes, one OpenRouter no longer offers, loading, and couldn't load. `case=<id>` draws one alone. The models are made
 * up here in the gateway's shape; nothing reaches a runner.
 */
const RUN: RunSettings = { runsOn: "cloudflare", harness: "claude-code", model: "deepseek/deepseek-v4.1-flash-1214", billing: "openrouter-key", plan: null, dailyLimit: 300, batchMinutes: 10, helperLimit: 6, warmMinutes: 0, system: "runner", onlyMyComputers: false, computer: "any" };
const FRESH = { fresh: "no", freshProblem: null, startFresh: () => {}, undoFresh: () => {} } as unknown as FreshControl;
const model = (id: string, name: string, maker: string, inPerM: number, outPerM: number, isPrivate = true): OpenRouterModel => ({ id, name, maker, inPerM, outPerM, private: isPrivate });
const MODELS: readonly OpenRouterModel[] = [
  model("anthropic/claude-sonnet-5.6", "Claude Sonnet 5.6", "Anthropic", 2, 10),
  model("minimax/minimax-m4", "MiniMax M4", "MiniMax", 0.8, 3.1),
  model("z-ai/glm-5.4", "GLM 5.4", "Z.ai", 1.4, 4.4),
  model("qwen/qwen4-35b-a3b", "Qwen4 35B A3B", "Qwen", 0.045, 0.27),
  model("deepseek/deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash 1214", "DeepSeek", 0.13, 0.27),
  model("x-ai/grok-4.7", "Grok 4.7", "SpaceXSI", 4, 12),
  model("moonshotai/kimi-k3.2-flash", "Kimi K3.2 Flash", "MoonshotAI", 0.4, 1.9, false),
  model("moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro", "MoonshotAI", 1.9, 9.5),
  model("moonshotai/kimi-k3", "Kimi K3", "MoonshotAI", 3, 15),
  model("nousresearch/a-model-with-a-very-long-name", "A model with a very long name that has to be cut 405B Instruct", "NousResearch", 0.6, 1.25, false),
];
const CASES: [string, string, string, NonNullable<BotRunIO["openRouterModels"]>][] = [
  ["list", "The list", RUN.model, async () => MODELS],
  ["keeps", "Picked: its host may keep notes", "moonshotai/kimi-k3.2-flash", async () => MODELS],
  ["gone", "OpenRouter no longer offers it", "maker/an-old-model", async () => MODELS],
  ["loading", "Loading", RUN.model, () => new Promise(() => {})],
  ["failed", "Couldn’t load", RUN.model, async () => null],
];

export function BotOpenRouterModelFixture({ only }: { only?: string }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.surface }]} contentContainerStyle={[styles.grid, { padding: width < 700 ? 16 : 32, gap: width < 700 ? 24 : 40 }]}>
      {CASES.filter(([id]) => only === undefined || id === only).map(([id, title, named, openRouterModels]) => (
        <View key={id} style={styles.case} testID={`bot-openrouter-model-case-${id}`}>
          <Text variant="treeMeta">{title}</Text>
          <BotRunRows
            slug={`fixture-${id}`}
            run={{ ...RUN, model: named }}
            environment={null}
            sealedKey={{ saved: true, billing: "openrouter-key", ends: "4f2a" }}
            io={{ openRouterModels } as unknown as BotRunIO}
            write={async () => null}
            onSealed={() => {}}
            environments={[]}
            workspace={undefined}
            fresh={FRESH}
            only={["harness", "model", "billing", "runs_on", "keys"]}
            ask={OPEN}
          />
        </View>
      ))}
    </ScrollView>
  );
}

// Every case starts with the row open.
const OPEN = { row: "model", n: 1 } as const;
const styles = StyleSheet.create({ page: { flex: 1 }, grid: { flexDirection: "row", flexWrap: "wrap" }, case: { width: 380, maxWidth: "100%", gap: 4 } });
