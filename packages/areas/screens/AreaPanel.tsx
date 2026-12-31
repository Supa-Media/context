/**
 * One area beside the list or the chart: its number and goal, who holds it, the projects that serve it, how it helps, its
 * sub-areas and its notes. Each is changed where it is drawn. What another part of Context draws is handed in.
 */
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { OwnerFace } from "@context/sdk/folder/parts";
import { Button, fonts, GroupHeading, ListGroup, ListRow, pointerType, ROW_FACE, RowFact, StatusWords, Text, touchType, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { AreaPanelProps, PanelNote } from "./contract";
import { PanelGoal } from "./PanelGoal";
import { PanelProjects } from "./PanelProjects";
import { Pick, valueType } from "./Pick";
import { holders } from "./SeatTools";

export function AreaPanel(props: AreaPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const { node, title, top, problem, head, projects, helps, notes, onOpen } = props;
  return (
    <View style={styles.panel} testID="area-panel">
      <View style={styles.head}>
        {head}
        <Text style={[styles.title, props.compact && styles.phoneTitle]} numberOfLines={2} role="heading" aria-level={2}>{title}</Text>
        {top ? null : (
          <View style={styles.row}>
            <Button label="Open area" kind="primary" size={props.compact ? "lg" : "sm"} onPress={() => onOpen(node.seat.folder)} accessibilityLabel={`Open ${title}`} testID="area-panel-open" />
          </View>
        )}
        {problem === null ? null : <Text variant="error" role="alert">{problem}</Text>}
      </View>
      <PanelNumber key={node.seat.folder} {...props} />
      <Section title="Owner">{props.owner}</Section>
      {projects === null ? null : (
        <Section title="Projects">
          <PanelProjects key={node.seat.folder} projects={projects} faceOf={props.faceOf} compact={props.compact} />
        </Section>
      )}
      <Section title="Routines">{props.routines}</Section>
      {helps === null ? null : (
        <Section title="Helps the objective">
          {helps.save === null ? <Text variant={valueType(props.compact)}>{helps.said}</Text> : (
            <View style={styles.row}>
              <Pick
                label="How it helps the objective"
                says={helps.said ?? "Not said"}
                choices={[...helps.words, { id: NONE, label: "None" }]}
                picked={helps.said ?? NONE}
                compact={props.compact}
                onPick={(word) => helps.save!(word === NONE ? null : word)}
                testID="area-panel-contribution"
              />
            </View>
          )}
          {helps.detail === "" ? null : <RowFact wrap>{helps.detail}</RowFact>}
        </Section>
      )}
      <Section title="Mail">{props.mail}</Section>
      <Section title="Needs approval">{props.rules}</Section>
      <SubAreas {...props} />
      {notes.length === 0 ? null : (
        <Section title="Notes">
          <ListGroup>
            {notes.map((note) => (
              <ListRow key={note.path} title={note.name} icon={note.kind === "folder" ? "folder" : "file"} role="link" oneLine {...sideOf(note)} onPress={() => onOpen(note.path)} testID={`area-panel-note-${note.path}`} />
            ))}
          </ListGroup>
        </Section>
      )}
    </View>
  );
}

const NONE = "";
const KIND: Partial<Record<PanelNote["kind"], string>> = { folder: "Folder", page: "Page", sheet: "CSV" };
const sideOf = ({ kind }: PanelNote) => (KIND[kind] === undefined ? {} : { side: KIND[kind] });

function Section({ title, children }: { title: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  if (children === null) return null;
  return (
    <View style={styles.section}>
      <GroupHeading>{title}</GroupHeading>
      {children}
    </View>
  );
}

function PanelNumber({ metric, compact, onPick }: AreaPanelProps) {
  const styles = useThemedStyles(makeStyles);
  const value = valueType(compact);
  const pick = onPick === null ? null : (
    <Button
      label={metric === null ? "Pick a metric" : "Change"}
      kind="quiet"
      size={compact ? "lg" : "sm"}
      onPress={onPick}
      accessibilityLabel={metric === null ? "Pick a metric" : "Change metric"}
      hasPopup="dialog"
      testID="area-panel-pick"
    />
  );
  if (metric === null) {
    return (
      <Section title="Metric">
        <View style={styles.row}>
          <Text variant={value} style={[styles.grow, styles.quiet]} testID="area-panel-metric">No metric yet</Text>
          {pick}
        </View>
      </Section>
    );
  }
  return (
    <Section title="Metric">
      <Row label="Name">
        <Text variant={value} style={styles.grow} testID="area-panel-metric">{metric.label}</Text>
        {pick}
      </Row>
      <Row label="Now">
        {metric.value === null ? <Text variant={value} style={styles.quiet}>No readings yet</Text> : (
          <>
            <Text variant={value} style={[styles.value, metric.quiet && styles.quiet]} testID="area-panel-value">{metric.value}</Text>
            {metric.status === null || metric.proposed !== null ? null : <StatusWords tone={metric.status.tone} variant="meta" testID="area-panel-status">{metric.status.words}</StatusWords>}
          </>
        )}
      </Row>
      <Row label="Goal"><PanelGoal goal={metric.goalLine} compact={compact} /></Row>
      {metric.proposed === null ? null : (
        <View style={styles.row} testID="area-panel-proposed">
          <Text variant="meta" style={[styles.grow, styles.quiet]}>This goal is proposed. Nobody has agreed it yet.</Text>
          {metric.proposed.agree === null ? null : <Button label="Agree" kind="quiet" size={compact ? "lg" : "sm"} onPress={metric.proposed.agree} accessibilityLabel="Agree the goal" testID="area-panel-agree" />}
        </View>
      )}
      <View style={styles.after}>
        {metric.trend}
        {metric.pace === "" ? null : <Text variant="meta" testID="area-panel-pace">{metric.pace}</Text>}
        {metric.about === "" ? null : <RowFact wrap>{metric.about}</RowFact>}
      </View>
    </Section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.row, styles.fact]}>
      <Text variant="meta" style={styles.label}>{label}</Text>
      <View style={styles.said}>{children}</View>
    </View>
  );
}

function SubAreas({ node, nameOf, faceOf, label, metricOf, onPeek }: AreaPanelProps) {
  if (node.areas.length === 0) return null;
  return (
    <Section title="Sub-areas">
      <ListGroup>
        {node.areas.map(({ seat }) => {
          const metric = metricOf(seat);
          const status = metric?.status ?? null;
          return (
            <ListRow
              key={seat.folder}
              title={nameOf(seat)}
              sub={metric === null || metric.value === null ? holders(seat, label) : `${metric.value} · ${holders(seat, label)}`}
              face={<OwnerFace face={faceOf(seat.owner)} size={ROW_FACE} />}
              {...(status === null ? {} : { side: <StatusWords tone={status.tone}>{status.words}</StatusWords> })}
              onPress={() => onPeek(seat.folder)}
              testID={`area-panel-sub-${seat.folder}`}
            />
          );
        })}
      </ListGroup>
    </Section>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { gap: 24 },
    head: { gap: 12 },
    // A panel's title is operated, not read, so it takes the interface's face.
    title: { fontFamily: fonts.body, fontSize: pointerType.h3, fontWeight: "600" },
    phoneTitle: { fontSize: touchType.h2 },
    section: { gap: 4 },
    row: { flexDirection: "row", alignItems: "center", gap: 12 },
    fact: { minHeight: 40 },
    label: { width: 60, flexShrink: 0, color: colors.muted },
    said: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 12, rowGap: 4 },
    grow: { flex: 1, minWidth: 0 },
    after: { gap: 4, paddingTop: 4 },
    value: { fontWeight: "600" },
    quiet: { color: colors.muted, fontWeight: "400" },
  });
