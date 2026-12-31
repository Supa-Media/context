/**
 * A routine's name, how often, which days and what times, and the sentence they make. Adding ends in "Create and write
 * the job", which writes the note and opens it. Editing writes each change as it is made.
 */
import { useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Icon, RowFact, SwipeChoice, Switch, Text, TextField, useThemedStyles, ViewSwitch, type Colors } from "@context/sdk/screens";
import type { RoutineWrites } from "./contract";
import { Pick, valueType } from "./Pick";
import { MAX_ROUTINE_TIMES, readTime, REPEATS, withDay, withRepeats, withTime, type Draft } from "./routineDraft";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const HOURS = [1, 2, 3, 4, 6, 8, 12];
const hourWords = (hours: number) => (hours === 1 ? "1 hour" : `${hours} hours`);

export interface RoutineEditorProps extends RoutineWrites {
  draft: Draft;
  /** The routine's note, editing one; absent adding. */
  path?: string;
  compact: boolean;
  /** Writes one change as it is made: null once written, or why not. */
  onChange?: (before: Draft, after: Draft) => Promise<string | null>;
  onOpen?: () => void;
  /** Adding: writes the note and opens it. */
  onCreate?: (draft: Draft) => Promise<string | null>;
  onDone: () => void;
}

export function RoutineEditor({ draft: initial, path, compact, words, errorWords, onChange, onOpen, onCreate, onDone }: RoutineEditorProps) {
  const listed = useThemedStyles(makeListed);
  const { draft, problem, setProblem, put } = useDraft(initial, onChange, errorWords);
  const [name, setName] = useState(initial.name);
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);
  const adding = onCreate !== undefined;
  const size = compact ? "lg" : "sm";
  const says = words({ ...draft, name });
  const commitName = () => {
    const said = name.trim();
    if (adding || said === draft.name.trim()) return;
    if (said !== "") return put({ ...draft, name: said });
    setName(draft.name);
    setProblem("A routine needs a name, so the old one is kept.");
  };
  const create = async () => {
    if (onCreate === undefined || creating.current) return;
    creating.current = true;
    setBusy(true);
    const why = await onCreate({ ...draft, name }).catch((error: unknown) => errorWords(error, "The routine couldn't be added. Try again."));
    creating.current = false;
    setBusy(false);
    if (why === null) onDone();
    else setProblem(why);
  };
  return (
    <View style={[styles.box, !adding && listed.row]} testID={adding ? "area-panel-routine-new" : `area-panel-routine-edit-${path ?? ""}`}>
      <TextField label="Name" size="md" value={name} onChangeText={setName} onBlur={commitName} onSubmitEditing={commitName} autoFocus={adding} placeholder="Pipeline check" testID="area-panel-routine-name" />
      <Part label="Repeats">
        <ViewSwitch label="Repeats" role="radiogroup" wrap value={draft.repeats} options={REPEATS.map((each) => ({ value: each, label: each }))} onChange={(each) => put(withRepeats(draft, each))} testID="area-panel-routine-repeats" />
      </Part>
      {draft.repeats !== "Hourly" ? null : (
        <Part label="Every">
          <Pick
            label="Every"
            says={hourWords(draft.everyHours)}
            picked={String(draft.everyHours)}
            choices={HOURS.map((hours) => ({ id: String(hours), label: hourWords(hours) }))}
            compact={compact}
            onPick={(hours) => put({ ...draft, everyHours: Number(hours) })}
            testID="area-panel-routine-hours"
          />
        </Part>
      )}
      {draft.repeats === "Hourly" || draft.repeats === "Monthly" ? null : (
        <Part label="On">
          <View style={styles.days} role="group" aria-label="Days">
            {DAYS.map((day, index) => (
              <SwipeChoice key={day} label={day[0]!} accessibilityLabel={day} on={draft.days.includes(index)} onPress={() => put(withDay(draft, index))} style={[styles.day, compact && styles.touchDay]} testID={`area-panel-routine-day-${index}`} />
            ))}
          </View>
        </Part>
      )}
      {draft.repeats === "Hourly" ? null : <Times draft={draft} compact={compact} put={put} onProblem={setProblem} />}
      {says === "" ? null : <RowFact wrap testID="area-panel-routine-words">{says}</RowFact>}
      {adding ? null : (
        <View style={styles.row}>
          <Switch value={!draft.paused} onValueChange={(runs) => put({ ...draft, paused: !runs })} label={`Run ${draft.name}`} testID="area-panel-routine-runs" />
          <Text variant={valueType(compact)}>{draft.paused ? "Paused" : "Runs on schedule"}</Text>
        </View>
      )}
      {problem === null ? null : <Text variant="error" role="alert">{problem}</Text>}
      <View style={styles.row}>
        {adding ? (
          <>
            <Button label="Create and write the job" kind="primary" size={size} disabled={busy || name.trim() === ""} onPress={() => void create()} testID="area-panel-routine-create" />
            <Button label="Cancel" kind="quiet" size={size} onPress={onDone} testID="area-panel-routine-cancel" />
          </>
        ) : (
          <>
            <Button label="Done" kind="primary" size={size} onPress={onDone} testID="area-panel-routine-done" />
            <Button label="Open the job" kind="quiet" size={size} onPress={() => onOpen?.()} testID="area-panel-routine-open" />
          </>
        )}
      </View>
    </View>
  );
}

/** The times it runs: each comes off with a press, and one more is typed. The last one stays. */
function Times({ draft, compact, put, onProblem }: { draft: Draft; compact: boolean; put: (next: Draft) => void; onProblem: (problem: string) => void }) {
  const [typing, setTyping] = useState<string | null>(null);
  // As tall as the field a time is typed in.
  const size = compact ? "lg" : "md";
  const add = () => {
    if (typing === null) return;
    if (typing.trim() === "") return setTyping(null);
    const time = readTime(typing);
    if (time === null) return onProblem("Write a time like 2 pm or 14:00.");
    setTyping(null);
    if (!draft.times.includes(time)) put(withTime(draft, time));
  };
  return (
    <Part label="At">
      <View style={styles.times}>
        {draft.times.length === 1 ? <Text variant={valueType(compact)}>{draft.times[0]}</Text> : draft.times.map((time) => (
          <Button key={time} label={time} kind="quiet" size={size} trailing={<Icon name="close" size={12} />} accessibilityLabel={`Remove ${time}`} onPress={() => put({ ...draft, times: draft.times.filter((each) => each !== time) })} testID={`area-panel-routine-time-remove-${time}`} />
        ))}
        {typing !== null ? (
          <TextField label="New time" labelHidden size="md" containerStyle={styles.typing} value={typing} onChangeText={setTyping} onBlur={add} onSubmitEditing={add} autoFocus placeholder="2 pm" testID="area-panel-routine-time-new" />
        ) : draft.times.length >= MAX_ROUTINE_TIMES ? null : (
          <Button label="Add a time" kind="quiet" size={size} icon={({ size: drawn, color }) => <Icon name="plus" size={drawn} color={color} />} onPress={() => setTyping("")} testID="area-panel-routine-time-add" />
        )}
      </View>
    </Part>
  );
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.part}>
      <Text variant="rowTitle" style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

/**
 * The draft, drawn at once and written in turn: one write at a time, each from what the last one left, so two quick
 * presses never race and a refusal goes back to what was written.
 */
function useDraft(initial: Draft, onChange: RoutineEditorProps["onChange"], errorWords: RoutineWrites["errorWords"]) {
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const written = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(initial);
  const write = useRef(onChange);
  write.current = onChange;
  const put = (next: Draft) => {
    latest.current = next;
    setDraft(next);
    setProblem(null);
    if (write.current === undefined) return;
    queue.current = queue.current.then(async () => {
      const why = await write.current!(written.current, next).catch((error: unknown) => errorWords(error, "The change couldn't be saved. Try again."));
      if (why === null) written.current = next;
      // With a later change waiting there is nothing to take back: it was made on top of this one, so it carries both.
      else if (next === latest.current) {
        setDraft(written.current);
        setProblem(why);
      }
    });
  };
  return { draft, problem, setProblem, put };
}

/** Among the rows: their margins, and the line between two of them. */
const makeListed = (colors: Colors) => StyleSheet.create({ row: { paddingHorizontal: 12, borderTopWidth: 1, borderTopColor: colors.line } });

const styles = StyleSheet.create({
  box: { paddingVertical: 12, gap: 12 },
  part: { gap: 4, alignItems: "flex-start" },
  // As a field's own label is.
  label: { fontWeight: "600" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  days: { flexDirection: "row", marginHorizontal: -6 },
  day: { minWidth: 32, alignItems: "center" },
  touchDay: { minWidth: 44, minHeight: 44 },
  times: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  typing: { width: 96 },
});
