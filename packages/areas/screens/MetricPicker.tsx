/** An area picks its one metric from the workspace's, and says what it should reach. Save writes one line of the area's own note. */
import { useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Busy, Button, Dialog, DialogActions, EmptyState, Icon, ListGroup, ListRow, Loading, RowFact, Text, TextField } from "@context/sdk/screens";
import type { MetricChoice, MetricPickerProps } from "./contract";
import { Pick, valueType } from "./Pick";

export function MetricPicker(props: MetricPickerProps) {
  const { area, compact, metrics, known, onNew, onConnect, onClose } = props;
  const [picked, setPicked] = useState(props.current);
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
      <Dialog title={`${area} metric`} onClose={onClose} closable width={WIDTH} testID="metric-picker">
        <EmptyState
          headline="No metrics in this workspace yet"
          level={2}
          detail={onConnect === null ? "Someone who can edit this workspace connects a source from its data folder." : "A metric is worked out from data: GitHub, Stripe or Cloudflare, Context's own notes, or rows you send from code. Connecting makes a data folder in your workspace, which you can rename or move."}
          {...(onConnect === null ? {} : { action: { label: "Connect a source", onPress: onConnect, testID: "metric-picker-connect" } })}
          testID="metric-picker-empty"
        />
      </Dialog>
    );
  }
  return (
    <Dialog title={`${area} metric`} onClose={onClose} width={WIDTH} testID="metric-picker">
      <TextField label="Find a metric" labelHidden size="md" leading={<Icon name="search" size={16} />} value={words} onChangeText={setWords} placeholder="Find a metric" testID="metric-picker-search" />
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {known ? null : <Loading words="Reading the workspace's metrics" place="line" />}
        {known && found.length === 0 ? <RowFact>No metric by that name</RowFact> : null}
        <ListGroup>
          {found.map((metric) => <Row key={metric.path} metric={metric} on={metric.path === picked} compact={compact} onPick={() => setPicked(metric.path)} />)}
        </ListGroup>
      </ScrollView>
      {onNew === null ? null : (
        <View style={styles.row}>
          <Button label="New metric" kind="quiet" size={compact ? "lg" : "sm"} icon={({ size, color }) => <Icon name="plus" size={size} color={color} />} onPress={onNew} testID="metric-picker-new" />
        </View>
      )}
      <View style={styles.goal}>
        <Text variant="rowTitle" style={styles.label}>Goal</Text>
        <View style={styles.fields}>
          <Pick label="Goal shape" says={shape} choices={props.goal.shapes} picked={shape} compact={compact} besideField onPick={setShape} testID="metric-target-shape" />
          <TextField label={`Goal, ${shape.toLowerCase()}`} labelHidden size="sm" containerStyle={styles.bar} value={bar} onChangeText={setBar} placeholder="$5" onSubmitEditing={() => void save()} testID="metric-target-value" />
        </View>
        <RowFact wrap testID="metric-target-hint">{props.judged(shape, bar)}</RowFact>
      </View>
      {problem === null ? <RowFact wrap>{choice === undefined ? "Pick a metric to save." : `Saved in ${props.savedIn}`}</RowFact> : <Text variant="error" role="alert" testID="metric-picker-problem">{problem}</Text>}
      <DialogActions>
        <Button label="Cancel" kind="quiet" onPress={onClose} testID="metric-picker-cancel" />
        <Button label="Save" kind="primary" {...(busy ? { leading: <Busy /> } : {})} disabled={choice === undefined || busy} onPress={() => void save()} testID="metric-picker-save" />
      </DialogActions>
    </Dialog>
  );
}

const WIDTH = 520;

function Row({ metric, on, compact, onPick }: { metric: MetricChoice; on: boolean; compact: boolean; onPick: () => void }) {
  return (
    <ListRow
      title={metric.name}
      {...(metric.from === "" ? {} : { sub: <RowFact wrap>{metric.from}</RowFact> })}
      side={
        <View style={styles.side}>
          {metric.trend}
          <Text variant={valueType(compact)} style={styles.value} numberOfLines={1}>{metric.value}</Text>
        </View>
      }
      label={[metric.name, metric.value, metric.from].filter((each) => each !== "").join(", ")}
      picked={on}
      {...(metric.taken ? { idle: true } : { onPress: onPick })}
      testID={`metric-option-${metric.path}`}
    />
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 0, flexShrink: 1 },
  row: { flexDirection: "row" },
  goal: { gap: 4 },
  label: { fontWeight: "600" },
  fields: { flexDirection: "row", alignItems: "stretch", gap: 8 },
  bar: { width: 120 },
  side: { flexDirection: "row", alignItems: "center", gap: 12 },
  value: { minWidth: 56, textAlign: "right" },
});
