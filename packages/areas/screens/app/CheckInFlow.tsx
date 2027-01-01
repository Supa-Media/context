/** Answer one area at a time. The count includes every area in the original list, even after a skip. */
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  areasType, BackButton, Button, layout, PickedName, pointerType, PressRow, space, Text, TextField, TextLink,
  touchType, useThemedStyles, type Colors,
} from "@context/sdk/screens";
import type { Question } from "../../rules/checkIns.js";
import type { CheckInFlowProps, CheckInItem, Drawings, State } from "./contract";
import { AreaBar, AreaTitle, useLanding, useSave } from "./parts";

export function CheckInFlow(page: CheckInFlowProps) {
  const { items, draw, compact, next, onClose } = page;
  const styles = useThemedStyles(makeStyles);
  const [steps, setSteps] = useState<State[]>([]);
  const item = items[steps.length];
  const answered = steps.some((state) => state !== "quiet");
  const { save, saving, problem, setProblem } = useSave();
  const landing = useLanding(`${steps.length} ${saving}`);

  function advance(state: State) {
    setProblem(null);
    setSteps([...steps, state]);
  }

  async function submit(values: Record<string, string>) {
    if (await save(() => page.onAnswer(item, values))) {
      advance(values.standing === "Slipping" ? "slipping" : "fine");
    }
  }

  return (
    <View {...landing} style={styles.page} testID="check-in">
      <AreaBar compact={compact}>
        <View style={styles.barEnd}>
          <BackButton to="Areas" touch={compact} onPress={onClose} disabled={saving} testID="check-in-back" />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.progress}
          contentContainerStyle={styles.rings}>
          {items.map(({ id }, index) => {
            const state = steps[index] ?? "quiet";
            return <draw.Ring key={id} seed={id} size={space.x4} state={state} part={state === "fine" ? 1 : state === "slipping" ? 0.5 : 0} />;
          })}
        </ScrollView>
        <View style={[styles.barEnd, styles.count]}>
          {item ? <Text variant="meta" testID="check-in-count">{steps.length + 1} of {items.length}</Text> : null}
        </View>
      </AreaBar>
      <ScrollView key={steps.length} keyboardShouldPersistTaps="handled" contentContainerStyle={compact ? styles.phone : styles.desktop}>
        {item ? (
          <Questions page={page} item={item} submit={submit} skip={() => advance("quiet")}
            saving={saving} problem={problem} setProblem={setProblem} />
        ) : (
          <View testID="check-in-done" style={styles.column}>
            <AreaTitle compact={compact}>{!items.length ? "Nothing to answer" : answered ? "That’s everything" : "Skipped for now"}</AreaTitle>
            {next && items.length ? <Text style={styles.good}>We’ll ask again {next}.</Text> : null}
            <Button testID="check-in-finish" kind="primary" label="Done" size={compact ? "lg" : "md"} onPress={onClose} />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function wording(question: Question) {
  return question.name === "standing" && question.ask === "standing" ? "How’s it going?" : question.ask;
}

interface QuestionsProps {
  page: CheckInFlowProps;
  item: CheckInItem;
  saving: boolean;
  problem: string | null;
  setProblem: (message: string | null) => void;
  submit: (values: Record<string, string>) => Promise<void>;
  skip: () => void;
}

function Questions({ page, item, saving, problem, setProblem, submit, skip }: QuestionsProps) {
  const { draw, compact, dayOf, label } = page;
  const { area, questions, last } = item;
  const styles = useThemedStyles(makeStyles);
  // Field names are the note's own, including names like "constructor".
  const [draft, setDraft] = useState(new Map<string, string>());
  const ordered = [...questions].sort((a, b) => Number(b.name === "standing") - Number(a.name === "standing"));

  function next() {
    if (saving) return;
    const entries: [string, string][] = [];
    for (const question of ordered) {
      const value = draft.get(question.name)?.trim();
      if (value && question.type === "number" && !Number.isFinite(Number(value))) {
        setProblem(`“${wording(question)}” needs a number.`);
        return;
      }
      if (value) entries.push([question.name, value]);
      else if (question.required) {
        setProblem(`Answer “${wording(question)}” or skip this one.`);
        return;
      }
    }
    if (!entries.length) skip();
    else void submit(Object.fromEntries(entries));
  }

  return (
    <View testID={`check-in-item-${item.id}`} style={styles.column}>
      <View style={styles.intro}>
        <AreaTitle compact={compact}>How’s {area.name}?</AreaTitle>
        {area.good ? <Text style={[styles.good, compact && styles.touch]}>{area.good}</Text> : null}
      </View>
      {last ? (
        <View testID="check-in-last" style={styles.last}>
          <draw.Face who={last.by} size={space.x8} />
          <View style={styles.grow}>
            <View style={styles.byline}>
              <Text style={styles.bold}>{label(last.by)}</Text>
              <Text variant="meta">{dayOf(last.at)}</Text>
            </View>
            <Text style={[styles.words, compact && styles.touch]}>
              {[last.standing ? `${last.standing}.` : "", last.words].filter(Boolean).join(" ")}
            </Text>
          </View>
        </View>
      ) : null}
      {ordered.map((question) => (
        <Field key={question.name} question={question} draw={draw} compact={compact} saving={saving}
          value={draft.get(question.name) ?? ""}
          change={(value) => {
            if (saving) return;
            setProblem(null);
            setDraft((previous) => new Map(previous).set(question.name, value));
          }} />
      ))}
      {problem ? <Text role="alert" variant="error">{problem}</Text> : null}
      <View style={styles.actions}>
        <Button label="Next" kind="primary" size={compact ? "lg" : "md"} disabled={saving} onPress={next} testID="check-in-next" />
        <TextLink style={compact ? styles.touchLink : undefined} label="Skip this one" disabled={saving} onPress={skip} testID="check-in-skip" />
      </View>
    </View>
  );
}

interface FieldProps {
  question: Question;
  draw: Drawings;
  compact: boolean;
  saving: boolean;
  value: string;
  change: (value: string) => void;
}

function Field({ question, draw, compact, saving, value, change }: FieldProps) {
  const styles = useThemedStyles(makeStyles);
  const { name, type } = question;
  const ask = wording(question);
  if (type !== "select" && type !== "checkbox") {
    const text = type === "text";
    const id = ["next", "skip", "count", "back", "last"].includes(name) ? `field-${name}` : name;
    return (
      <TextField label={ask} testID={`check-in-${id}`} value={value} onChangeText={change} editable={!saving}
        keyboardType={type === "number" ? "decimal-pad" : "default"} multiline={text} blurOnSubmit={false}
        style={text ? styles.paragraph : type === "number" ? styles.number : undefined}
        numberOfLines={text ? 3 : 1} maxLength={text || type === "line" ? question.max : undefined} />
    );
  }
  const standing = name === "standing";
  const options = standing ? ["Good", "Slipping"] : type === "checkbox" ? ["yes", "no"] : question.options ?? [];
  return (
    <View style={styles.intro}>
      {!standing || question.ask !== "standing" ? <Text style={styles.bold}>{ask}</Text> : null}
      <View role="group" accessibilityLabel={ask} style={styles.options}>
        {options.map((option) => {
          const selected = value === option;
          const title = type === "checkbox" ? option === "yes" ? "Yes" : "No" : option;
          const seed = `${name}-${option}`;
          return (
            <PressRow key={option} testID={`check-in-${seed}`} style={styles.choice} hoverStyle={styles.hover}
              accessibilityLabel={`${title}${selected ? ", selected" : ""}`} disabled={saving}
              onPress={() => change(selected && !question.required ? "" : option)}>
              {standing ? <draw.Ring seed={seed} size={space.x6} state={option === "Good" ? "fine" : "slipping"}
                part={option === "Good" ? 1 : 0.5} /> : null}
              <View style={styles.grow}>
                <PickedName on={selected} seed={seed}>
                  <Text style={[styles.option, compact && styles.touch, selected && styles.selected]}>{title}</Text>
                </PickedName>
              </View>
            </PressRow>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  page: { flex: 1, minWidth: 0, backgroundColor: colors.noteSheet },
  barEnd: { minWidth: 3 * space.x8 },
  count: { alignItems: "flex-end" },
  progress: { flex: 1, minWidth: 0 },
  rings: { flexGrow: 1, justifyContent: "center", alignItems: "center", gap: space.x2 },
  desktop: { padding: layout.notePadX, paddingTop: 2 * space.x8 },
  phone: { padding: space.x4, paddingTop: space.x6, paddingBottom: space.x8 },
  column: { width: "100%", maxWidth: layout.noteColumn - 2 * space.x5, alignSelf: "center", gap: space.x6 },
  intro: { gap: space.x2 },
  good: { fontSize: pointerType.lede, lineHeight: space.x6, color: colors.muted },
  last: { flexDirection: "row", gap: space.x3, marginTop: space.x2 },
  grow: { flex: 1, minWidth: 0 },
  byline: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, alignItems: "center" },
  bold: { fontSize: pointerType.ui, fontWeight: "600" },
  words: { fontSize: areasType.value, lineHeight: space.x5 },
  options: { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  choice: { minHeight: layout.phoneTopBar, flexDirection: "row", alignItems: "center", gap: space.x3,
    paddingVertical: space.x2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  option: { fontSize: pointerType.lede, lineHeight: space.x6 },
  touchLink: { fontSize: touchType.ui, paddingVertical: space.x3, lineHeight: space.x5 },
  touch: { fontSize: touchType.body, lineHeight: space.x6 },
  selected: { fontWeight: "600", color: colors.pickInk },
  hover: { backgroundColor: colors.rowSelected },
  paragraph: { minHeight: 3 * space.x8 },
  number: { width: 5 * space.x6, maxWidth: "100%" },
  actions: { flexDirection: "row", gap: space.x5, alignItems: "center", flexWrap: "wrap" },
});
