/**
 * A routine's editor, in place in the area panel (`PanelRoutines.tsx`): Name, Repeats (the folder), On (`on:`), At
 * (`at:`, several allowed) and the sentence they make, as the approved artboards draw it. Adding, it ends in "Create
 * and write the job", which writes the note and opens it so the job can be typed. Editing, each change is written as
 * it is made, the way every other panel field is, with "Runs on schedule" (`paused:`), "Open the job" and "Done".
 */

import { errorWords } from "../../browser/errorWords";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { TextLink } from "../../../../design/components/TextLink";
import { Switch } from "../../../../design/components/Switch";
import { Text } from "../../../../design/components/Text";
import { useFieldEdge } from "../../../../design/fieldEdge";
import { useFieldFont } from "../../../../design/fieldFont";
import { fonts, pointerType, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { MAX_ROUTINE_TIMES } from "@context/shared/src/areaRoutines.cjs";
import { draftWords, readTime, REPEATS, ROUTINE_ZONE_WORDS, withRepeats, type Draft, type Repeats } from "./areaRoutines";
import { Field } from "./panelFields";

const DAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** The steps Every N hours offers. */
const HOURS = [1, 2, 3, 4, 6, 8, 12];

export function RoutineEditor({
  area,
  root,
  draft: initial,
  path,
  onChange,
  onOpen,
  onCreate,
  onDone,
}: {
  area: string;
  root: string;
  draft: Draft;
  /** The routine's note, editing one; absent adding. */
  path?: string;
  /** Writes one change as it is made: null once written, or why not. */
  onChange?: (before: Draft, after: Draft) => Promise<string | null>;
  onOpen?: () => void;
  /** Adding: writes the note and opens it. */
  onCreate?: (draft: Draft) => Promise<string | null>;
  onDone: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const fieldFont = useFieldFont(pointerType.ui);
  const { edge, marks } = useFieldEdge();
  const adding = onCreate !== undefined;
  const [draft, setDraft] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [typing, setTyping] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const words = draftWords(area, root, { ...draft, name });

  // What the note holds as far as this editor knows, and the writes waiting their turn: one at a time, in order,
  // each from what the last one left, so two quick taps never race and a refusal goes back to what was written.
  const written = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef({ onChange });
  latest.current.onChange = onChange;
  const creating = useRef(false);

  /** One change: drawn at once, written when editing, taken back if refused. */
  const put = (next: Draft) => {
    setDraft(next);
    setProblem(null);
    if (adding || onChange === undefined) return;
    queue.current = queue.current.then(async () => {
      const write = latest.current.onChange;
      if (write === undefined) return;
      const why = await write(written.current, next).catch((error: unknown) =>
        errorWords(error, "The change couldn't be saved. Try again."),
      );
      if (why === null) written.current = next;
      else {
        setDraft(written.current);
        setProblem(why);
      }
    });
  };
  const commitName = () => {
    const trimmed = name.trim();
    if (adding || trimmed === draft.name.trim()) return;
    if (trimmed === "") {
      setName(draft.name);
      return setProblem("A routine needs a name, so the old one is kept.");
    }
    put({ ...draft, name: trimmed });
  };
  const toggleDay = (day: number) => {
    const on = draft.days.includes(day);
    if (on && draft.days.length === 1) return;
    put({ ...draft, days: on ? draft.days.filter((each) => each !== day) : [...draft.days, day].sort((a, b) => a - b) });
  };
  const addTime = () => {
    if (typing === null) return;
    const time = readTime(typing);
    if (typing.trim() === "") return setTyping(null);
    if (time === null) return setProblem("Write a time like 2 pm or 14:00.");
    setTyping(null);
    if (!draft.times.includes(time)) put({ ...draft, times: sortTimes([...draft.times, time]) });
  };
  const create = async () => {
    if (onCreate === undefined || creating.current) return;
    creating.current = true;
    setBusy(true);
    let why: string | null;
    try {
      why = await onCreate({ ...draft, name });
    } catch (error) {
      why = errorWords(error, "The routine couldn't be added. Try again.");
    } finally {
      creating.current = false;
      setBusy(false);
    }
    if (why === null) onDone();
    else setProblem(why);
  };
  // The step at or just under the routine's own (an `every-5-hours` folder steps from 4).
  const hours = Math.max(0, HOURS.filter((step) => step <= draft.everyHours).length - 1);

  return (
    <View style={styles.box} testID={adding ? "area-panel-routine-new" : `area-panel-routine-edit-${path ?? ""}`}>
      <Field label="Name">
        <TextInput
          value={name}
          onChangeText={setName}
          onFocus={marks.onFocus}
          onBlur={() => {
            marks.onBlur();
            commitName();
          }}
          onSubmitEditing={commitName}
          autoFocus={adding}
          accessibilityLabel="Routine name"
          placeholder="e.g. Pipeline check"
          placeholderTextColor={colors.muted}
          style={[styles.input, fieldFont, !adding && styles.inputQuiet, edge]}
          testID="area-panel-routine-name"
        />
      </Field>
      <Field label="Repeats">
        <View style={styles.chips} role="radiogroup" aria-label="Repeats">
          {REPEATS.map((each: Repeats) => {
            const on = each === draft.repeats;
            return (
              <Pressable
                hitSlop={4}
                key={each}
                onPress={() => put(withRepeats(draft, each))}
                role="radio"
                aria-checked={on}
                style={[styles.chip, on && styles.chipOn]}
                testID={`area-panel-routine-repeats-${each}`}
              >
                <Text variant="treeMeta" style={on ? styles.chipWordOn : styles.chipWord}>
                  {each}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Field>
      {draft.repeats === "Hourly" ? (
        <Field label="Every">
          <View style={styles.inline}>
            <Pressable
              hitSlop={8}
              role="button"
              accessibilityLabel="Fewer hours"
              disabled={hours <= 0}
              onPress={() => put({ ...draft, everyHours: HOURS[Math.max(0, hours - 1)]! })}
              style={styles.step}
              testID="area-panel-routine-hours-less"
            >
              <Icon name="minus" size={11} />
            </Pressable>
            <Text variant="tree">{draft.everyHours === 1 ? "1 hour" : `${draft.everyHours} hours`}</Text>
            <Pressable
              hitSlop={8}
              role="button"
              accessibilityLabel="More hours"
              disabled={hours >= HOURS.length - 1}
              onPress={() => put({ ...draft, everyHours: HOURS[Math.min(HOURS.length - 1, hours + 1)]! })}
              style={styles.step}
              testID="area-panel-routine-hours-more"
            >
              <Icon name="plus" size={11} />
            </Pressable>
          </View>
          {words === "" ? null : <Text variant="treeMeta" style={styles.muted}>{`${words}.`}</Text>}
        </Field>
      ) : (
        <>
          {draft.repeats === "Monthly" ? null : (
            <Field label="On">
              <View style={styles.days} role="group" aria-label="Days">
                {DAY_LETTERS.map((letter, day) => {
                  const on = draft.days.includes(day);
                  return (
                    <Pressable
                      hitSlop={4}
                      key={day}
                      onPress={() => toggleDay(day)}
                      role="checkbox"
                      aria-checked={on}
                      accessibilityLabel={DAY_NAMES[day]}
                      style={[styles.day, on && styles.chipOn]}
                      testID={`area-panel-routine-day-${day}`}
                    >
                      <Text variant="treeMeta" style={on ? styles.chipWordOn : styles.chipWord}>
                        {letter}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Field>
          )}
          <Field label="At">
            <View style={styles.chips}>
              {draft.times.map((time) => (
                <View key={time} style={styles.time}>
                  <Text variant="treeMeta" style={styles.timeWord}>
                    {time}
                  </Text>
                  <Pressable
                    role="button"
                    accessibilityLabel={`Remove ${time}`}
                    hitSlop={6}
                    disabled={draft.times.length === 1}
                    onPress={() => put({ ...draft, times: draft.times.filter((each) => each !== time) })}
                    testID={`area-panel-routine-time-remove-${time}`}
                  >
                    <Icon name="close" size={10} />
                  </Pressable>
                </View>
              ))}
              {typing !== null ? (
                <TextField
                  label="New time"
                  labelHidden
                  size="sm"
                  containerStyle={styles.timeInput}
                  value={typing}
                  onChangeText={setTyping}
                  onBlur={addTime}
                  onSubmitEditing={addTime}
                  autoFocus
                  accessibilityLabel="New time"
                  placeholder="2 pm"
                  testID="area-panel-routine-time-new"
                />
              ) : draft.times.length < MAX_ROUTINE_TIMES ? (
                <Pressable
                  hitSlop={8}
                  role="button"
                  onPress={() => setTyping("")}
                  accessibilityLabel="Add a time"
                  style={styles.timeAdd}
                  testID="area-panel-routine-time-add"
                >
                  <Icon name="plus" size={11} />
                </Pressable>
              ) : null}
            </View>
            {words === "" ? null : <Text variant="treeMeta" style={styles.muted} testID="area-panel-routine-words">{`${words}, ${ROUTINE_ZONE_WORDS}.`}</Text>}
          </Field>
        </>
      )}
      {adding ? null : (
        <View style={styles.inline}>
          <Switch
            value={!draft.paused}
            onValueChange={(runs) => put({ ...draft, paused: !runs })}
            label={`Run ${draft.name}`}
            testID="area-panel-routine-runs"
          />
          <Text variant="tree">{draft.paused ? "Paused" : "Runs on schedule"}</Text>
        </View>
      )}
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.crit}>
          {problem}
        </Text>
      )}
      <View style={styles.foot}>
        {adding ? (
          <>
            <Pressable hitSlop={8} role="button" onPress={onDone} style={styles.link} testID="area-panel-routine-cancel">
              <Text variant="treeMeta" style={styles.muted}>Cancel</Text>
            </Pressable>
            <Button label="Create and write the job" kind="primary" size="sm" style={{ alignSelf: "center" }} onPress={() => void create()} disabled={busy || name.trim() === ""} testID="area-panel-routine-create" />
          </>
        ) : (
          <>
            <TextLink label="Open the job" onPress={() => onOpen?.()} style={styles.openJob} testID="area-panel-routine-open" />
            <Pressable hitSlop={8} role="button" onPress={onDone} style={styles.link} testID="area-panel-routine-done">
              <Text variant="treeMeta" style={styles.doneWord}>Done</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

/** "9 am", "1 pm", "5 pm", in the day's order. */
function sortTimes(times: readonly string[]): string[] {
  const minutes = (time: string) => {
    const match = /^(\d{1,2})(?::(\d{2}))? (am|pm)$/.exec(time);
    if (match === null) return 0;
    return ((Number(match[1]) % 12) + (match[3] === "pm" ? 12 : 0)) * 60 + Number(match[2] ?? 0);
  };
  return [...times].sort((a, b) => minutes(a) - minutes(b));
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    muted: { color: colors.muted },
    crit: { color: colors.critText },
    // Flat: the editor sits under its row with a hairline, no box and no fill.
    box: { paddingVertical: space.x2, gap: space.x3, borderBottomWidth: 1, borderBottomColor: colors.line },
    inline: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    input: {
      fontFamily: fonts.body,
      color: colors.text,
      height: 32,
      paddingHorizontal: 8,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.control,
      backgroundColor: colors.surface,
      ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
    },
    inputQuiet: { borderColor: "transparent", backgroundColor: "transparent", paddingHorizontal: 6, marginLeft: -6 },
    // The choices are plain words, the chosen one in text colour at 600: no pill, no box, no fill.
    chips: { flexDirection: "row", flexWrap: "wrap", gap: space.x3, marginBottom: 2 },
    chip: { paddingVertical: 2 },
    chipOn: {},
    chipWord: { color: colors.text2 },
    chipWordOn: { color: colors.text, fontWeight: "600" },
    days: { flexDirection: "row", gap: space.x3 },
    day: { width: 20, height: 24, alignItems: "center", justifyContent: "center" },
    // A time is a plain word with its remove mark beside it.
    time: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 2 },
    timeWord: { color: colors.text, fontWeight: "600" },
    timeAdd: { width: 24, height: 22, alignItems: "center", justifyContent: "center" },
    timeInput: { width: 72 },
    step: { width: 24, height: 22, alignItems: "center", justifyContent: "center" },
    foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: space.x1 },
    // "Open area"'s button.
    link: { alignSelf: "flex-start", paddingVertical: space.x1 },
    openJob: { alignSelf: "flex-start", fontSize: pointerType.meta, lineHeight: 16 },
    doneWord: { color: colors.text, fontWeight: "600" },
  });
