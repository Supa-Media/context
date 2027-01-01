/** An area picks its one metric from the workspace's, and says what it should reach. Save writes one line of the area's own note. */
import { useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Busy, Button, Dialog, DialogActions, EmptyState, GroupHeading, Icon, ListGroup, ListRow, Loading, RowFact, Text, TextField } from "@context/sdk/screens";
import type { MetricChoice, MetricPickerProps } from "./contract";
import { Pick, valueType } from "./Pick";

export function MetricPicker(props: MetricPickerProps) {
  const { area, compact, metrics, known, onNew, onConnect, onClose } = props;
  const [chosen, setPicked] = useState<string | null>(null);
  // The area's own until somebody picks: its note may be read after the dialog opens.
  const picked = chosen ?? props.current;
  const { height } = useWindowDimensions();
  const [roomy] = useState(() => height >= ROOMY && (!props.compact || Platform.OS === "web"));
  const [shape, setShape] = useState(props.goal.shape);
  const [bar, setBar] = useState(props.goal.bar);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const saving = useRef(false);
  const choice = metrics.find(({ path, taken }) => path === picked && !taken);
  const said = words.trim().toLowerCase();
  const found = metrics.filter(({ name, from }) => `${name}\n${from}`.toLowerCase().includes(said));
  const save = async () => {
    if (choice === undefined || saving.current) return;
    saving.current = true;
    setBusy(true);
    setProblem(null);
    const why = await props.onSave(choice.path, shape, bar).catch(() => "That change could not be saved.");
    saving.current = false;
    setBusy(false);
    if (why === null) onClose();
    else setProblem(why);
  };
  if (known && metrics.length === 0) {
    return (
      <Dialog title={`${area} metric`} onClose={onClose} closable testID="metric-picker">
        <EmptyState
          headline="No metrics yet"
          level={2}
          detail={onConnect === null ? "Someone who can edit this workspace can connect a source." : "Connect a source, such as GitHub or Stripe, to make one."}
          {...(onConnect === null ? {} : { action: { label: "Connect a source", onPress: onConnect, testID: "metric-picker-connect" } })}
          testID="metric-picker-empty"
        />
      </Dialog>
    );
  }
  const goal = (
    <View>
      <GroupHeading>Goal</GroupHeading>
      <View style={styles.goal}>
        <View style={styles.fields}>
          <Pick label="Goal shape" says={shape} choices={props.goal.shapes} picked={shape} compact={compact} besideField onPick={setShape} testID="metric-target-shape" />
          <TextField label={`Goal, ${shape.toLowerCase()}`} labelHidden size="md" containerStyle={styles.bar} value={bar} onChangeText={setBar} placeholder="A number" onSubmitEditing={() => void save()} testID="metric-target-value" />
        </View>
        <RowFact wrap testID="metric-target-hint">{props.judged(shape, bar)}</RowFact>
      </View>
    </View>
  );
  // With room, the goal stays under the list. In a short window, or a phone's app, whose keyboard takes half the screen,
  // it scrolls with the list, so Save is always in reach. Settled as it opens: a browser's keyboard shrinks the window too,
  // and moving the goal then would take the field from under the person typing in it.
  return (
    <Dialog title={`${area} metric`} onClose={onClose} testID="metric-picker">
      <TextField label="Find a metric" labelHidden size="md" leading={<Icon name="search" size={16} />} value={words} onChangeText={setWords} placeholder="Find a metric" testID="metric-picker-search" />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {known ? null : <Loading words="Reading the workspace's metrics" place="line" />}
        {known && found.length === 0 ? (
          <View style={styles.none}>
            <RowFact>No matching metric</RowFact>
            <Button label="Clear" kind="quiet" size={compact ? "lg" : "sm"} onPress={() => setWords("")} testID="metric-picker-clear" />
          </View>
        ) : null}
        <ListGroup>
          {found.map((metric) => <Row key={metric.path} metric={metric} on={metric.path === picked} compact={compact} onPick={() => setPicked(metric.path)} />)}
        </ListGroup>
        {onNew === null ? null : (
          <View style={styles.row}>
            <Button label="New metric" kind="quiet" size={compact ? "lg" : "md"} icon={({ size, color }) => <Icon name="plus" size={size} color={color} />} onPress={onNew} testID="metric-picker-new" />
          </View>
        )}
        {roomy ? null : goal}
      </ScrollView>
      {roomy ? goal : null}
      {problem === null ? <RowFact wrap>{choice === undefined ? "Pick a metric to save." : `Saves to ${props.savedIn}`}</RowFact> : <Text variant="error" role="alert" testID="metric-picker-problem">{problem}</Text>}
      <DialogActions>
        <Button label="Cancel" kind="quiet" onPress={onClose} testID="metric-picker-cancel" />
        <Button label="Save" kind="primary" {...(busy ? { leading: <Busy /> } : {})} disabled={choice === undefined || busy} onPress={() => void save()} testID="metric-picker-save" />
      </DialogActions>
    </Dialog>
  );
}

/** The window height that holds the goal and a few metrics at once. */
const ROOMY = 640;

function Row({ metric, on, compact, onPick }: { metric: MetricChoice; on: boolean; compact: boolean; onPick: () => void }) {
  return (
    <ListRow
      title={metric.name}
      {...(metric.from === "" ? {} : { sub: metric.from })}
      oneLine
      side={metric.taken ? "Rename to pick" : (
        <View style={styles.side}>
          {metric.trend}
          <Text variant={valueType(compact)} style={styles.value} numberOfLines={1}>{metric.value ?? ""}</Text>
        </View>
      )}
      label={[metric.name, metric.value ?? "loading", metric.from, on && Platform.OS !== "web" ? "picked" : ""].filter((each) => each !== "").join(", ")}
      picked={on}
      {...(metric.taken ? { idle: true } : { onPress: onPick })}
      testID={`metric-option-${metric.path}`}
    />
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { gap: 12 },
  none: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  row: { flexDirection: "row" },
  goal: { gap: 4 },
  fields: { flexDirection: "row", alignItems: "stretch", gap: 8 },
  bar: { width: 120 },
  side: { flexDirection: "row", alignItems: "center", gap: 12 },
  value: { minWidth: 56, textAlign: "right" },
});
