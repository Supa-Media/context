import { StyleSheet, View } from "react-native";
import { PressRow } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { AgentIdentityFace, useAgentShownName } from "../faces/AgentIdentityFace";
import { agoShort, describeAgent, noteName, type ActiveAgent } from "./agentActivity";

/**
 * Who the foot line's "N agents active" is about, newest first.
 *
 * One row per agent: its face and name (the bot's own picture and name, else
 * its person's; never the app it runs in, a robot or a colour square: Seyi,
 * 2026-12-03), and what it last did in words
 * ("Wrote launch-plan", "Read 4 notes"). Pressing a row opens the note that
 * event was about. The list is a glance, so no per-agent history. The full
 * record of what agents wrote is `activity.md`, one line above.
 */
export function AgentList({
  agents,
  now,
  onOpen,
}: {
  agents: readonly ActiveAgent[];
  /** Passed in, for the reason `ActivityList` takes one: every "4s" agrees. */
  now: number;
  onOpen: (path: string) => void;
}) {
  const styles = useThemedStyles(sheet);
  return (
    <View style={styles.list}>
      {agents.map((agent) => (
        <AgentRow key={agent.id} agent={agent} now={now} onOpen={onOpen} />
      ))}
    </View>
  );
}

function AgentRow({ agent, now, onOpen }: { agent: ActiveAgent; now: number; onOpen: (path: string) => void }) {
  const styles = useThemedStyles(sheet);
  const name = useAgentShownName(agent.name, agent.bot);
  return (
    <PressRow
      accessibilityLabel={`${name}. ${describeAgent(agent)}. Open ${noteName(agent.path)}`}
      onPress={() => onOpen(agent.path)}
      radius={radii.sm}
      style={styles.row}
      hoverStyle={styles.rowHover}
      testID={`agent-row-${agent.id}`}
    >
      <AgentIdentityFace name={agent.name} bot={agent.bot} size={20} />
      <View style={styles.body}>
        <Text variant="tree" numberOfLines={1} style={styles.name}>
          {name}
        </Text>
        <Text variant="treeMeta" numberOfLines={1} style={styles.meta}>
          {describeAgent(agent)}
        </Text>
      </View>
      <Text variant="treeMeta" numberOfLines={1} style={styles.when}>
        {agoShort(agent.at, now)}
      </Text>
    </PressRow>
  );
}

/** Up to three agents' faces, overlapped, for the foot line: the same faces the list draws. */
export function AgentStack({ agents }: { agents: readonly ActiveAgent[] }) {
  const styles = useThemedStyles(sheet);
  return (
    <View style={styles.stack} aria-hidden>
      {agents.slice(0, 3).map((agent, index) => (
        <View key={agent.id} style={index === 0 ? null : styles.stacked} testID={`agent-stack-${agent.id}`}>
          <AgentIdentityFace name={agent.name} bot={agent.bot} size={12} />
        </View>
      ))}
    </View>
  );
}

const sheet = (colors: Colors) =>
  StyleSheet.create({
    list: { paddingVertical: space.x1 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingVertical: space.x2,
      paddingHorizontal: space.x3,
    },
    rowHover: { backgroundColor: colors.chipFill },
    body: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    name: { color: colors.text2 },
    meta: { color: colors.chromeMuted },
    when: { color: colors.chromeMuted, flexShrink: 0 },
    stack: { flexDirection: "row", alignItems: "center" },
    stacked: { marginLeft: -3 },
  });
