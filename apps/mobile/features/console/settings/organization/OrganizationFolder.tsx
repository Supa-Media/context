import { errorWords } from "../../files/browser/errorWords";
import type { Id } from "@context/convex/_generated/dataModel";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { Button } from "../../../design/components/Button";
import { EmptyState } from "../../../design/components/EmptyState";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { ConsoleContext } from "../../types";
import { PositionInbox } from "./PositionInbox";
import { OrganizationChart } from "./OrganizationChart";
import {
  canEditPosition,
  PositionNoteForm,
  type EditablePositionNote,
  type PositionNote,
} from "./PositionNoteForm";
import { requestAuthority, type Chart } from "./projectAuthority";

type FolderChart = Omit<Chart, "positions"> & { positions: PositionNote[] };
type ChartResult =
  | {
      chart: FolderChart | null;
      version: number;
      canCreate: boolean;
      mine: string[];
      issues: string[];
    }
  | { error: string };

type Props = { context: ConsoleContext; onPositionsChanged?: () => void };

export function OrganizationFolder(props: Props) {
  return (
    <WorkspaceChart
      key={JSON.stringify([props.context.id, props.context.slug])}
      {...props}
    />
  );
}

function WorkspaceChart({
  context: { id, slug, role },
  onPositionsChanged,
}: Props) {
  const mint = useConsoleGrant();
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<{
    mint: typeof mint;
    position: EditablePositionNote | null;
  }>();
  const reload = () => {
    setEditing(undefined);
    setAttempt((current) => current + 1);
  };
  const [loaded, setLoaded] = useState<{
    mint: typeof mint;
    attempt: number;
    result: ChartResult;
  }>();
  const result =
    loaded?.mint === mint && loaded.attempt === attempt
      ? loaded.result
      : undefined;

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const body = await requestAuthority({
          url: `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(slug)}/files/project-authority`,
          workspaceId: id,
          request: { action: "chart" },
          token: async (refresh) =>
            (await mint({ workspaceId: id as Id<"workspaces"> }, refresh))
              .accessToken,
        });
        const { version, chart } = body as {
          version: number;
          chart: FolderChart | null;
        };
        if (
          !Number.isInteger(version) ||
          version < 0 ||
          (chart !== null &&
            (!Array.isArray(chart?.positions) ||
              !Array.isArray(chart.links) ||
              !chart.authorizedHumans))
        ) {
          throw new Error("The workspace returned an unreadable chart.");
        }
        if (active) {
          setLoaded({
            mint,
            attempt,
            result: {
              chart: chart && { ...chart, rules: [] },
              version,
              canCreate: body.canCreate === true,
              mine: Array.isArray(body.myPositions)
                ? body.myPositions.filter(
                    (i): i is string => typeof i === "string",
                  )
                : [],
              issues: Array.isArray(body.issues)
                ? body.issues.filter(
                    (issue): issue is string => typeof issue === "string",
                  )
                : [],
            },
          });
        }
      } catch (issue) {
        if (active) {
          const error =
            errorWords(issue, "The workspace couldn’t load the chart.");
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
        icon="people"
        headline="Chart unavailable"
        detail={
          <Text variant="paneSub" accessibilityRole="alert" style={{ textAlign: "center" }}>
            {result.error}
          </Text>
        }
        action={{ label: "Retry", onPress: reload }}
      />
    );
  }
  const positions = result.chart?.positions ?? [];
  if (editing?.mint === mint) {
    return (
      <PositionNoteForm
        workspaceId={id as Id<"workspaces">}
        position={editing.position}
        positions={positions}
        onSave={(changed) => {
          reload();
          if (changed) onPositionsChanged?.();
        }}
        onReload={reload}
        onCancel={() => setEditing(undefined)}
      />
    );
  }

  const editable = new Map(
    positions
      .filter(canEditPosition)
      .map((position) => [position.id, position]),
  );
  return (
    <View style={{ gap: space.x3 }}>
      {result.issues.map((issue, index) => (
        <Text key={index} variant="rowSub">
          {issue}
        </Text>
      ))}
      {result.canCreate && (
        <Button
          label="Create position"
          size="lg"
          onPress={() => setEditing({ mint, position: null })}
        />
      )}
      {result.chart?.positions.length ? (
        <OrganizationChart
          chart={result.chart}
          renderInbox={(seat) => (
            <PositionInbox
              key={JSON.stringify([id, seat.id, result.version])}
              position={seat.id}
              canRead={role === "owner" || result.mine.includes(seat.id)}
              slug={slug}
              workspaceId={id}
              version={result.version}
            />
          )}
          version={result.version}
          editablePositions={new Set(editable.keys())}
          editPosition={(id) => {
            const position = editable.get(id);
            if (position) setEditing({ mint, position });
          }}
        />
      ) : (
        <EmptyState icon="people" headline="No chart yet" />
      )}
    </View>
  );
}
