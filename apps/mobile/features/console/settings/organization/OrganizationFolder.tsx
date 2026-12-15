import type { Id } from "@context/convex/_generated/dataModel";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { EmptyState } from "../../../design/components/EmptyState";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { ConsoleContext } from "../../types";
import { OrganizationChart } from "./OrganizationChart";
import { requestAuthority, type Chart } from "./projectAuthority";

type ChartResult = { chart: Chart | null; version: number } | { error: string };

export function OrganizationFolder({ context }: { context: ConsoleContext }) {
  return <WorkspaceChart key={JSON.stringify([context.id, context.slug])} context={context} />;
}

function WorkspaceChart({ context: { id, slug } }: { context: ConsoleContext }) {
  const mint = useConsoleGrant();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ mint: typeof mint; attempt: number; result: ChartResult }>();
  const result = loaded?.mint === mint && loaded.attempt === attempt ? loaded.result : undefined;

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const body = await requestAuthority({
          url: `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(slug)}/files/project-authority`,
          workspaceId: id,
          request: { action: "chart" },
          token: async (refresh) =>
            (await mint({ workspaceId: id as Id<"workspaces"> }, refresh)).accessToken,
        });
        const { version, chart } = body as { version: number; chart: Chart | null };
        if (
          !Number.isInteger(version) ||
          version < 0 ||
          (chart !== null &&
            (!Array.isArray(chart?.positions) || !Array.isArray(chart.links) || !chart.authorizedHumans))
        ) {
          throw new Error("The workspace returned an unreadable chart.");
        }
        if (active)
          setLoaded({ mint, attempt, result: { chart: chart && { ...chart, rules: [] }, version } });
      } catch (issue) {
        if (active) {
          const error = issue instanceof Error ? issue.message : "The workspace couldn’t load the chart.";
          setLoaded({ mint, attempt, result: { error } });
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [attempt, id, mint, slug]);

  if (result === undefined) {
    return (
      <View style={{ paddingVertical: space.x4 }}>
        <Text variant="rowSub" accessibilityLiveRegion="polite">
          Loading organization…
        </Text>
      </View>
    );
  }
  if ("error" in result) {
    return (
      <EmptyState
        headline="Chart unavailable"
        detail={
          <Text variant="paneSub" accessibilityRole="alert">
            {result.error}
          </Text>
        }
        action={{ label: "Retry", onPress: () => setAttempt((current) => current + 1) }}
      />
    );
  }
  if (!result.chart?.positions.length) return <EmptyState headline="No chart yet" />;
  return <OrganizationChart chart={result.chart} version={result.version} />;
}
