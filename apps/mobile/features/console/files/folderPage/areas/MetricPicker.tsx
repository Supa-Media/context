/**
 * An area picks its one metric (the data sources boards, 05; empty, 13b): the
 * workspace's metrics as radio rows, each with the sources it reads, the
 * areas that use it, its trend and its latest value worked out as it is
 * read; "New metric…"; and the area's own target, Over or Under a value, with
 * a line saying when it is drawn green. Save writes the seat's own line,
 * `metrics: [Revenue per AI dollar · target over $5]`, to the area's
 * `about.md` (`areaMetric.ts`, `pickedEdit`), and nothing else.
 *
 * A card in the middle of the window on a pointer; a sheet on a phone's
 * bottom edge, where the target's value has a line of its own beside Over
 * and Under so neither word is cut (the board clips "Under").
 */

import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { TextField } from "../../../../design/components/Input";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { pointerType, radii } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { OwnerFace, type Face } from "../Glyphs";
import { splitTarget, type TargetMode } from "../../data/targets";
import { optionMatches, targetHint, type MetricOption } from "./areaMetric";
import { EmptyPicker, NewMetricRow, OptionRow, Segment } from "./MetricPickerParts";

export interface MetricPickerProps {
  /** The area as drawn: "Finance". */
  area: string;
  face: Face;
  /** Its owner as drawn, or null for none. */
  owner: string | null;
  /** The note Save writes: `areas/finance/about.md`. */
  aboutPath: string;
  options: readonly MetricOption[];
  /** The data folder's notes have come: an empty list is then "no metrics" rather than "not read yet". */
  known: boolean;
  /** The option the area's metric is now, by path; null for none or one only its `metrics.csv` reads. */
  current: string | null;
  /** The area's target as written, `over $5`, or null. */
  target: string | null;
  /** A phone's bottom sheet. */
  sheet: boolean;
  /** Makes a metric note and opens it; absent for someone who may not write. */
  onNewMetric?: () => void;
  /** Connect a source; absent for someone who may not. */
  onConnect?: () => void;
  /** Writes the seat line; resolves null once saved, or why not. `target`, when given, is the goal's line as it is written. */
  onSave: (option: MetricOption, mode: TargetMode, value: string, target?: string | null) => Promise<string | null>;
  onClose: () => void;
}

export function MetricPicker(props: MetricPickerProps) {
  const { area, face, owner, aboutPath, options, known, current, sheet, onNewMetric, onConnect, onSave, onClose } = props;
  const styles = useThemedStyles(makeStyles);
  const start = splitTarget(props.target);
  const [picked, setPicked] = useState<string | null>(current);
  const [mode, setMode] = useState<TargetMode>(start.mode);
  const [value, setValue] = useState(start.value);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = useMemo(() => options.filter((option) => optionMatches(option, query)), [options, query]);
  const empty = known && options.length === 0;
  const choice = options.find((option) => option.path === picked && !option.duplicate) ?? null;

  const save = async () => {
    if (choice === null || busy) return;
    setBusy(true);
    setProblem(null);
    const why = await onSave(choice, mode, value).catch(() => "That change could not be saved.");
    setBusy(false);
    if (why === null) onClose();
    else setProblem(why);
  };

  const target = (
    <View style={styles.targetBlock}>
      <Text style={styles.label}>Target</Text>
      <View style={styles.targetRow}>
        <Segment mode={mode} phone={sheet} onChange={setMode} />
        <TextField
          label="Target value"
          labelHidden
          size="md"
          containerStyle={sheet ? styles.valueFieldPhone : styles.valueField}
          value={value}
          onChangeText={setValue}
          placeholder="$5"
          accessibilityLabel="Target value"
          onSubmitEditing={() => void save()}
          testID="metric-target-value"
        />
        {sheet ? null : (
          <Text style={styles.hint} testID="metric-target-hint">
            {targetHint(mode, value)}
          </Text>
        )}
      </View>
      {sheet ? (
        <Text style={[styles.hint, styles.hintPhone]} testID="metric-target-hint">
          {targetHint(mode, value)}
        </Text>
      ) : null}
    </View>
  );

  return (
    <Dialog title={`${area} metric`} onClose={onClose} sheet={sheet} width={520} testID="metric-picker">
      <View style={styles.sub}>
        <OwnerFace face={face} size={14} />
        <Text style={styles.subWords} numberOfLines={1}>{`${area} · ${owner ?? "No owner"}`}</Text>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {empty ? (
          <EmptyPicker phone={sheet} {...(onConnect === undefined ? {} : { onConnect })} />
        ) : (
          <>
            <TextField
              label="Search the workspace's metrics"
              labelHidden
              size="md"
              leading={<Icon name="search" size={13} />}
              value={query}
              onChangeText={setQuery}
              placeholder="Search the workspace's metrics"
              accessibilityLabel="Search the workspace's metrics"
              testID="metric-picker-search"
            />
            <View style={styles.list} role="radiogroup" accessibilityLabel="Workspace metrics">
              {!known ? <Text style={styles.waiting}>Reading the workspace's metrics…</Text> : null}
              {known && shown.length === 0 ? <Text style={styles.waiting}>No metric has those words.</Text> : null}
              {shown.map((option, at) => (
                <OptionRow key={option.path} option={option} on={option.path === picked} first={at === 0} phone={sheet} onPick={() => setPicked(option.path)} />
              ))}
              {onNewMetric === undefined ? null : <NewMetricRow phone={sheet} onPress={onNewMetric} />}
            </View>
            {target}
          </>
        )}
        {problem === null ? null : (
          <Text variant="error" role="alert" testID="metric-picker-problem">
            {problem}
          </Text>
        )}
      </ScrollView>

      {empty ? (
        <Text style={styles.note}>
          {onConnect === undefined ? "A metric is a note in the data folder's metrics folder." : (
            <>
              Connecting makes a <Text style={styles.noteStrong}>data</Text> folder in your workspace. You can rename or move it; Context finds it by what it holds.
            </>
          )}
        </Text>
      ) : (
        <>
          <Text style={styles.note}>{`Saved in ${aboutPath}`}</Text>
          <DialogActions>
            <Button label="Cancel" variant="dialog" onPress={onClose} testID="metric-picker-cancel" />
            <Button
              label={busy ? "Saving…" : "Save"}
              variant="dialogPrimary"
              disabled={choice === null || busy}
              onPress={() => void save()}
              testID="metric-picker-save"
            />
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    sub: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: -4 },
    subWords: { fontSize: pointerType.meta, lineHeight: 17, color: colors.muted },
    scroll: { flexGrow: 0, flexShrink: 1 },
    body: { gap: 14 },

    list: { borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, backgroundColor: colors.cardSurface, overflow: "hidden" },
    waiting: { fontSize: pointerType.meta, color: colors.muted, padding: 12 },

    targetBlock: { gap: 6 },
    label: { fontSize: pointerType.meta, lineHeight: 16, fontWeight: "600", color: colors.text2 },
    targetRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    valueField: { width: 112 },
    valueFieldPhone: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
    hint: { flexShrink: 1, fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    hintPhone: { fontSize: pointerType.ui, lineHeight: 18 },

    note: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    noteStrong: { fontWeight: "600", color: colors.text2 },
  });
