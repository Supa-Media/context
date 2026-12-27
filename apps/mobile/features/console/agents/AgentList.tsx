import { StyleSheet, View } from "react-native";
import { ListGroup, ListRow, ROW_FACE } from "../../design/components/ListRow";
import { space } from "../../design/tokens";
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
  return (
    <View style={styles.list}>
      <ListGroup>
        {agents.map((agent) => (
          <AgentRow key={agent.id} agent={agent} now={now} onOpen={onOpen} />
        ))}
      </ListGroup>
    </View>
  );
}

function AgentRow({ agent, now, onOpen }: { agent: ActiveAgent; now: number; onOpen: (path: string) => void }) {
  const name = useAgentShownName(agent.name, agent.bot);
  return (
    <ListRow
      title={name}
      sub={describeAgent(agent)}
      face={<AgentIdentityFace name={agent.name} bot={agent.bot} size={ROW_FACE} />}
      side={agoShort(agent.at, now)}
      oneLine
      label={`${name}. ${describeAgent(agent)}. Open ${noteName(agent.path)}`}
      onPress={() => onOpen(agent.path)}
      testID={`agent-row-${agent.id}`}
    />
  );
}

/** Up to three agents' faces, overlapped, for the foot line: the same faces the list draws. */
export function AgentStack({ agents }: { agents: readonly ActiveAgent[] }) {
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

const styles = StyleSheet.create({
  list: { paddingVertical: space.x1, paddingHorizontal: space.x3 },
  stack: { flexDirection: "row", alignItems: "center" },
  stacked: { marginLeft: -3 },
});
