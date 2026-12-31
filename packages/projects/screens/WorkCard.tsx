/** A project's row on a phone, under Leads and Areas: its name, then the table's facts in three lines of labelled pairs. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ListRow, RowFact, space, StatusWords } from "@context/sdk/screens";
import type { WorkFacts, WorkRow } from "./logic/workFacts";
import { Verified, Words } from "./WorkParts";

export function WorkCard({ row, facts }: { row: WorkRow; facts: WorkFacts }) {
  const { status } = row;
  const { stage, timing, activity } = facts;
  return (
    <ListRow
      title={row.name}
      picked={row.picked}
      onPress={row.onPress}
      label={facts.label}
      testID="projects-focus-row"
      sub={
        <View style={styles.facts}>
          <View style={styles.line}>
            <Fact label="Lifecycle stage" style={styles.half}>
              <View style={styles.shrink}>
                {stage === "Unavailable" && status !== null ? null : <Words>{stage}</Words>}
                {status === null ? null : (
                  <StatusWords tone={status.tone} variant="meta">
                    {status.words}
                  </StatusWords>
                )}
              </View>
            </Fact>
            <Fact label="Size" style={styles.size}>
              <Words>{facts.size ?? "Unset"}</Words>
            </Fact>
            <Fact label="Verified" style={styles.number}>
              <Verified facts={facts} />
            </Fact>
          </View>
          <View style={styles.line}>
            <Fact label="Activity" style={styles.half}>
              {activity === "Working" ? (
                <StatusWords tone="track" variant="meta">
                  Working
                </StatusWords>
              ) : (
                <Words>{activity}</Words>
              )}
            </Fact>
            <Fact label="Step time" style={styles.number}>
              <View style={styles.number}>
                {timing?.over ? (
                  <StatusWords tone="blocked" variant="meta" numberOfLines={1}>
                    Over 2×
                  </StatusWords>
                ) : null}
                <Words>{timing?.label ?? (stage === "Finished" ? "—" : "Unknown")}</Words>
                {timing?.step ? <RowFact wrap>{timing.step}</RowFact> : null}
              </View>
            </Fact>
          </View>
          <View style={styles.line}>
            <Fact label="Assignee" style={styles.half}>
              <View style={styles.person}>
                {row.face}
                <View style={styles.shrink}>
                  <Words>{facts.assignee || "Not assigned"}</Words>
                  {row.position ? <RowFact wrap>{row.position}</RowFact> : null}
                </View>
              </View>
            </Fact>
            <Fact label="Owner" style={styles.half}>
              <Words>{facts.owner || "Unset"}</Words>
            </Fact>
          </View>
        </View>
      }
    />
  );
}

function Fact({ label, style, children }: { label: string; style: object; children: ReactNode }) {
  return (
    <View style={style}>
      <RowFact>{label}</RowFact>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  facts: { gap: space.x2, paddingTop: space.x1 },
  line: { flexDirection: "row", gap: space.x3, alignItems: "flex-start" },
  half: { flex: 1, minWidth: 0 },
  size: { width: 46 },
  number: { alignItems: "flex-end", width: 106 },
  person: { flexDirection: "row", alignItems: "center", gap: space.x2, maxWidth: "100%" },
  shrink: { flexShrink: 1, minWidth: 0, maxWidth: "100%" },
});
