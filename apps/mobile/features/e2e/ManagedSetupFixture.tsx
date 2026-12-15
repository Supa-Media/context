import { useState } from "react";
import { ScrollView, View } from "react-native";
import { runSettings } from "@context/shared/src/botRunner.cjs";
import { ThemeProvider, useColors } from "../design/theme";
import { Text } from "../design/components/Text";
import { ManagedHarness } from "../console/files/folderPage/areas/ManagedHarness";
import type {
  ManagedSetup,
  SetupAnswer,
} from "../console/files/folderPage/areas/useBotRunIO";

export function ManagedSetupFixture() {
  const params = new URLSearchParams(
    typeof window === "undefined" ? "" : window.location.search,
  );
  return (
    <ThemeProvider scheme={params.get("theme") === "dark" ? "dark" : "light"}>
      <Setup />
    </ThemeProvider>
  );
}

function Setup() {
  const colors = useColors();
  const [current, save] = useState(
    runSettings({
      harness: "codex",
      model: "gpt-6.3-astra",
      billing: "subscription",
      runs_on: "cloudflare",
    }),
  );
  const [model, choose] = useState("");
  const [closed, close] = useState(false);
  const request: ManagedSetup = async (a) => {
    const info = {
      revision: "demo",
      current,
      active: { harness: "codex", model: "gpt-6.3-astra" },
    };
    if (a.harness !== "antigravity") return info;
    if (a.op === "test") {
      choose(a.model!);
      return { ...info, testId: "tested" };
    }
    if (a.op === "switch")
      return {
        ...info,
        current: { ...current, harness: "antigravity", model },
      };
    const rows = [
      "gemini-4-neon-high",
      "fixture-unknown-42",
      "claude-sonnet-5-5-low",
    ];
    return {
      ...info,
      accountRef: "saved",
      configuredAccount:
        current.harness === "antigravity" ? "saved" : undefined,
      models: rows.map((id) => ({ id, label: id })),
      quota: [
        {
          buckets: [
            { remaining: 0.78, window: "weekly" },
            { remaining: 0.95, window: "5h" },
          ],
        },
      ],
    } as unknown as SetupAnswer;
  };
  return (
    <ScrollView
      style={{ backgroundColor: colors.surface }}
      contentContainerStyle={{ padding: 18 }}
    >
      <View
        style={{ gap: 16, alignSelf: "center", maxWidth: 510, width: "100%" }}
      >
        <Text variant="body">Field notes · Direct mail</Text>
        {closed ? null : (
          <ManagedHarness
            bot="field-notes"
            run={current}
            request={request}
            close={() => close(true)}
            onSaved={save}
          />
        )}
      </View>
    </ScrollView>
  );
}
