import { ScrollView, View } from "react-native";
import { AppFrame } from "../app/AppFrame";
import { useE2EFixtureConsoleData } from "../console/e2eFixtureData";
import { ConnectionsPane } from "../console/panes/ConnectionsPane";
import { SwitcherMenu } from "../console/SwitcherMenu";
import type { ConsoleClient, ConsoleData } from "../console/types";
import { StatusBar } from "../design/components/StatusBar";
import { space } from "../design/tokens";
import { useColors } from "../design/theme";

/**
 * @connections on invented data, for looking at the Connections page with a dense list.
 * `/e2e-fixture?screen=connections`. Seven AI apps, five of them the viewer's
 * and two a colleague's (no revoke, so the buttons draw disabled). The real
 * `AppFrame` and `StatusBar` around the real pane; nothing behind them.
 */
const CLIENTS: ConsoleClient[] = [
  {
    id: "c-claude",
    name: "Claude",
    context: "@ada",
    detail: "Read and write · last used 4 minutes ago",
    mine: true,
    status: "ok",
  },
  {
    id: "c-chatgpt",
    name: "ChatGPT",
    context: "@ada",
    detail: "Read only · last used yesterday",
    mine: true,
    status: "ok",
  },
  {
    id: "c-cursor",
    name: "Cursor",
    context: "@riverside",
    detail: "Read and write · last used 2 hours ago",
    mine: true,
    status: "ok",
  },
  {
    id: "c-claude-code",
    name: "Claude Code",
    context: "@ada",
    detail: "Read and write · last used 12 minutes ago",
    mine: true,
    status: "ok",
  },
  {
    id: "c-codex",
    name: "Codex",
    context: "@riverside",
    detail: "Read only · last used 3 days ago",
    mine: true,
    status: "neutral",
  },
  {
    id: "c-raycast",
    name: "Raycast",
    context: "@riverside",
    detail: "Read and write · last used 6 days ago",
    mine: false,
    status: "neutral",
  },
  {
    id: "c-zed",
    name: "Zed",
    context: "@ada",
    detail: "Read only · last used 20 days ago",
    mine: false,
    status: "neutral",
  },
];

export function ConnectionsFixture() {
  const colors = useColors();
  const demo = useE2EFixtureConsoleData();
  const data: ConsoleData = {
    ...demo,
    endpoint: "https://context.lc/mcp",
    clients: CLIENTS,
    loading: false,
  };
  const account = (trigger?: "avatar") => (
    <SwitcherMenu
      data={data}
      label="Connections"
      onOpenContext={() => {}}
      trigger={trigger}
    />
  );
  return (
    <AppFrame
      account={account("avatar")}
      status={<StatusBar segments={[{ id: "path", text: "Connections", tone: "quiet", mono: true }]} />}
    >
      <View style={{ flex: 1, height: "100%", backgroundColor: colors.ground }}>
        <ScrollView contentContainerStyle={{ padding: space.x8 }}>
          <ConnectionsPane data={data} />
        </ScrollView>
      </View>
    </AppFrame>
  );
}
