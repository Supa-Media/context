/** A check-in is an ordinary note. Its details lead to the schedule and the note's text. */
import { useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  BackButton, Button, Dialog, DialogActions, fonts, Icon, layout, MoreMenu, PageTitle, PickedName, pointerType,
  PickMenu, Popover, PressRow, space, SwipeChoice, TableHead, TableRow, Text, TextField, touchType, useThemedStyles, type Anchor, type Colors,
} from "@context/sdk/screens";
import type { Question } from "../../rules/checkIns.js";
import type { CheckInNoteProps } from "./contract";
import { AreaBar, useLanding, useSave } from "./parts";

type When = CheckInNoteProps["when"];
type Add = NonNullable<CheckInNoteProps["onQuestion"]>;
const kinds = { line: "Words", number: "A number", checkbox: "Yes or no" };

export function CheckInNote(page: CheckInNoteProps) {
  const { compact, when, whenWords, asks, about, paused, intro, questions, onWhen, onText, onPause, onQuestion } = page;
  const styles = useThemedStyles(makeStyles);
  // Keep the editor for the version the writer saw when the dialog opened.
  const [adding, setAdding] = useState<Add | null>(null);
  const [width, setWidth] = useState(0);
  const stacked = compact || (width > 0 && width < layout.noteColumn - layout.notePadX);
  const { save, saving, problem, setProblem } = useSave();
  const landing = useLanding(saving);
  const detail = [styles.muted, compact && styles.touchDetail];
  return (
    <View {...landing} testID="check-in-note" style={styles.page}>
      <AreaBar compact={compact}>
        <View style={styles.grow}>
          <BackButton testID="check-in-note-back" to={page.backTo} touch={compact} onPress={page.onBack} disabled={saving} />
        </View>
        <MoreMenu label="Check-in actions" touch={compact} testID="check-in-more"
          items={[
            ...(onPause ? [{ id: "pause", label: paused ? "Start asking again" : "Pause", disabled: saving, testID: "check-in-pause" }] : []),
            { id: "text", label: "Open as text", disabled: saving, testID: "check-in-text" },
          ]}
          onSelect={(id) => {
            if (saving) return;
            if (id === "text") onText();
            else if (onPause) void save(() => onPause(!paused));
          }} />
      </AreaBar>
      <ScrollView contentContainerStyle={compact ? styles.phone : styles.desktop}>
        <View style={styles.column} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          <PageTitle compact={compact}>{page.title}</PageTitle>
          <View testID="check-in-details" style={styles.details}>
            {onWhen ? (
              <Schedule when={when} words={whenWords} compact={compact} saving={saving}
                change={(next) => void save(() => onWhen(next))} />
            ) : <Text style={detail}>{whenWords}</Text>}
            <Text aria-hidden style={styles.muted}>·</Text>
            {[["asks", `Asks ${asks}`], ["about", `About ${about}`]].map(([key, words]) => (
              <View key={key} style={styles.dotted}>
              <PressRow testID={`check-in-${key}`} accessibilityLabel={`${words}. ${onWhen ? "Change" : "Open as text"}`}
                style={[styles.detail, compact && styles.touch]} hoverStyle={styles.hover} disabled={saving} onPress={onText}>
                <Text style={detail}>{words}</Text>
              </PressRow>
              {key === "asks" ? <Text aria-hidden style={styles.muted}>·</Text> : null}
              </View>
            ))}
            {paused ? <Text style={detail}>Paused</Text> : null}
          </View>
          {problem ? <Text role="alert" variant="error">{problem}</Text> : null}
          {intro ? <Text style={[styles.reading, styles.intro, compact && styles.phoneReading]}>{intro}</Text> : null}
          <PageTitle level={2} compact={compact} style={styles.heading}>Questions</PageTitle>
          {questions.map((q) => (
            <View testID={`check-in-question-${q.name}`} key={q.name} style={[styles.row, !stacked && styles.across]}>
              <Text style={[styles.reading, !stacked && styles.grow, compact && styles.phoneReading]}>
                {wordingOf(q)}
              </Text>
              <Text style={[styles.muted, !stacked && styles.kind]}>{answerKind(q)}</Text>
            </View>
          ))}
          {onQuestion ? (
            <PressRow testID="check-in-add-question" accessibilityLabel="Add a question" disabled={saving}
              style={styles.add} hoverStyle={styles.hover} onPress={() => { setProblem(null); setAdding(() => onQuestion); }}>
              <Icon name="plus" size={compact ? space.x5 : space.x4} />
              <Text style={detail}>Add a question</Text>
            </PressRow>
          ) : null}
          <PageTitle level={2} compact={compact} style={[styles.heading, styles.answers]}>Answers</PageTitle>
          <Answers page={page} stacked={stacked} />
        </View>
      </ScrollView>
      {adding && onQuestion ? <AddQuestion add={adding} close={() => setAdding(null)} compact={compact} /> : null}
    </View>
  );
}

function wordingOf(q: Question) {
  return q.name === "standing" && q.ask === "standing" ? "How’s it going?" : q.ask;
}

function answerKind(q: Question) {
  if (q.type === "select") return q.options?.join(" or ") || "A choice";
  if (q.type === "date") return "A date";
  if (q.type === "number" || q.type === "checkbox") return kinds[q.type];
  return q.required ? "Words" : "Words, optional";
}

type Reply = CheckInNoteProps["answers"][number];

/** What one answer said to one question. The first words question is the one the answer keeps apart. */
function replyTo(question: Question, questions: readonly Question[], { words, rest }: Reply) {
  const other = rest.find(({ ask }) => ask === question.ask);
  if (other) return other.value;
  const first = questions.find(({ name, type }) => name !== "standing" && (type === "text" || type === "line"));
  return first === question ? words : "";
}

function Answers({ page, stacked }: { page: CheckInNoteProps; stacked: boolean }) {
  const { draw, label, dayOf, answers, questions } = page;
  const styles = useThemedStyles(makeStyles);
  if (!answers.length) return <Text style={styles.muted}>Nobody has answered yet.</Text>;
  const mark = (id: string, standing: Reply["standing"]) => standing ? (
    <draw.Ring seed={id} state={standing === "Good" ? "fine" : "slipping"} size={space.x4} part={standing === "Good" ? 1 : 0.5} />
  ) : null;
  const who = (by: string) => (
    <View style={styles.person}>
      <draw.Face who={by} size={stacked ? space.x7 : space.x5} />
      <Text style={[styles.body, styles.shrink, stacked && styles.phoneName]}>{label(by)}</Text>
    </View>
  );
  if (stacked) return answers.map(({ id, by, standing, words, rest, at }) => {
    const said = [standing, words, ...rest.map(({ ask, value }) => `${ask} ${value}`)].filter(Boolean).join(" · ");
    return (
      <View key={id} testID={`check-in-answer-${id}`} style={[styles.row, styles.phoneAnswer]}>
        {who(by)}
        <View style={styles.person}>
          {mark(id, standing)}
          <Text style={[styles.touchDetail, styles.shrink]}>
            {said}<Text style={styles.muted}>{said ? " ·\u00a0" : ""}{dayOf(at)}</Text>
          </Text>
        </View>
      </View>
    );
  });
  const columns = [
    { label: "When", width: 3 * space.x8 },
    { label: "Who", width: 4 * space.x6 },
    ...questions.map((question) => ({ label: wordingOf(question), hint: wordingOf(question), flex: question.type === "text" || question.type === "line" ? 2 : 1 })),
  ];
  return (
    <View role="table" accessibilityLabel="Answers">
      <TableHead columns={columns} inset={0} />
      {answers.map((answer, index) => (
        <TableRow key={answer.id} columns={columns} inset={0} last={index === answers.length - 1} testID={`check-in-answer-${answer.id}`}
          cells={[
            dayOf(answer.at),
            who(answer.by),
            ...questions.map((question) => question.name === "standing" ? (
              <View key={question.name} style={styles.person}>
                {mark(answer.id, answer.standing)}
                <Text style={styles.body}>{answer.standing ?? ""}</Text>
              </View>
            ) : <Text key={question.name} style={[styles.body, styles.cell]}>{replyTo(question, questions, answer)}</Text>),
          ]} />
      ))}
    </View>
  );
}

function AddQuestion({ add, compact, close }: { add: Add; compact: boolean; close: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const [words, setWords] = useState("");
  const [type, setType] = useState<keyof typeof kinds>("line");
  const { save, saving, problem, setProblem } = useSave();
  const ask = words.trim();

  async function submit() {
    if (ask && await save(() => add({ ask, type }))) close();
  }

  return (
    <Dialog title="Add a question" testID="check-in-ask" onClose={close} dismissable={!saving}>
      <TextField label="Question" testID="check-in-ask-words" autoFocus value={words} editable={!saving}
        onChangeText={(text) => { setWords(text); setProblem(null); }} onSubmitEditing={submit} />
      <View role="radiogroup" accessibilityLabel="Answer" style={styles.types}>
        {(["line", "number", "checkbox"] as const).map((kind) => (
          <SwipeChoice key={kind} testID={`check-in-ask-${kind}`} radio label={kinds[kind]} on={type === kind}
            disabled={saving} style={compact && styles.touch} onPress={() => { setType(kind); setProblem(null); }} />
        ))}
      </View>
      {problem ? <Text variant="error" role="alert">{problem}</Text> : null}
      <DialogActions>
        <Button label="Cancel" kind="quiet" size={compact ? "lg" : "md"} onPress={close} disabled={saving} testID="check-in-ask-cancel" />
        <Button label="Add" kind="primary" size={compact ? "lg" : "md"} onPress={submit} disabled={!ask || saving} testID="check-in-ask-save" />
      </DialogActions>
    </Dialog>
  );
}

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekly = (every: When["every"]) => every === "week" || every === "2 weeks";

function withFrequency(when: When, every: When["every"]): When {
  if (every === when.every) return when;
  const keepDay = weekly(when.every) && weekly(every);
  const on = every === "day" ? null : keepDay ? when.on ?? 1 : 1;
  return { ...when, every, on };
}

function clock(hour: number, minute: number) {
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

interface ScheduleProps {
  when: When;
  words: string;
  compact: boolean;
  saving: boolean;
  change: (next: When) => void;
}

function Schedule({ when, words, compact, saving, change }: ScheduleProps) {
  const styles = useThemedStyles(makeStyles);
  const button = useRef<View>(null);
  const [from, setFrom] = useState<Anchor | null>(null);
  function open() {
    const node = button.current;
    if (!node) return;
    if ("getBoundingClientRect" in node && typeof node.getBoundingClientRect === "function") {
      const { left, top, width, height } = node.getBoundingClientRect();
      setFrom({ x: left, y: top, width, height });
    } else {
      node.measureInWindow((x, y, width, height) => setFrom({ x, y, width, height }));
    }
  }
  function choice(id: string, label: string, selected: boolean, next: When) {
    return (
      <PressRow key={id} testID={`check-in-${id}`} accessibilityLabel={label} ariaCurrent={selected} disabled={saving}
        style={[styles.choice, compact && styles.touch]} hoverStyle={styles.hover}
        onPress={() => { setFrom(null); change(next); }}>
        <PickedName on={selected} seed={id}>
          <Text style={[styles.body, compact && styles.touchDetail, selected && styles.selected]}>{label}</Text>
        </PickedName>
      </PressRow>
    );
  }
  const { at, every, on } = when;

  return (
    <View ref={button} collapsable={false} style={styles.shrink}>
      <PressRow accessibilityLabel={`${words}. Change`} ariaHasPopup="menu" ariaExpanded={!!from} disabled={saving}
        testID="check-in-when" onPress={open} style={[styles.detail, compact && styles.touch]} hoverStyle={styles.hover}>
        <Text style={[styles.muted, compact && styles.touchDetail, from && styles.open]}>{words}</Text>
      </PressRow>
      {from ? (
        <Popover name="When to ask" anchor={from} width={compact ? 9 * space.x8 : 10 * space.x6}
          onDismiss={() => setFrom(null)}>
          <View style={styles.frequency}>
            {(["day", "week", "2 weeks", "month"] as const).map((value) =>
              choice(`every-${value}`, value === "2 weeks" ? "Every two weeks" : `Every ${value}`, value === every, withFrequency(when, value)))}
          </View>
          <View style={styles.pickers}>
            {weekly(every) ? (
              <PickMenu label={weekdays[on ?? 1]!} accessibilityLabel="Day of the week" testID="check-in-on" disabled={saving}
                options={weekdays.map((label, day) => ({ key: String(day), label }))} selected={String(on ?? 1)}
                onPick={(day) => change({ ...when, on: Number(day) })} />
            ) : null}
            <PickMenu label={clock(at.hour, at.minute)} accessibilityLabel="Time" testID="check-in-at" disabled={saving}
              options={Array.from({ length: 24 }, (_, hour) => ({ key: String(hour), label: clock(hour, at.minute) }))}
              selected={String(at.hour)} onPick={(hour) => change({ ...when, at: { ...at, hour: Number(hour) } })} />
          </View>
        </Popover>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  page: { flex: 1, minWidth: 0, backgroundColor: colors.noteSheet },
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0, maxWidth: "100%" },
  desktop: { padding: layout.notePadX, paddingTop: space.x6 },
  phone: { padding: space.x5, paddingTop: space.x3, paddingBottom: space.x8 },
  column: { width: "100%", maxWidth: layout.noteColumn, alignSelf: "center" },
  details: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x2, marginTop: space.x2 },
  detail: { maxWidth: "100%", minHeight: space.x6, justifyContent: "center" },
  touch: { minHeight: layout.minTouchTarget },
  hover: { backgroundColor: colors.rowSelected },
  open: { textDecorationLine: "underline", color: colors.text },
  intro: { marginTop: space.x7 },
  reading: { fontFamily: fonts.reading, fontSize: pointerType.body, lineHeight: space.x6 },
  phoneReading: { fontSize: touchType.body, lineHeight: space.x7 },
  heading: { marginTop: space.x8, marginBottom: space.x2, fontSize: pointerType.h2, lineHeight: space.x8 },
  row: { minHeight: layout.minTouchTarget, paddingVertical: space.x2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  across: { flexDirection: "row", alignItems: "center", gap: space.x4 },
  kind: { maxWidth: "45%", textAlign: "right" },
  muted: { fontSize: pointerType.ui, lineHeight: space.x5, color: colors.muted },
  body: { fontSize: pointerType.ui, lineHeight: space.x5 },
  touchDetail: { fontSize: pointerType.lede, lineHeight: space.x6 },
  add: { flexDirection: "row", gap: space.x2, alignItems: "center", minHeight: layout.minTouchTarget, alignSelf: "flex-start" },
  answers: { marginTop: space.x6 },
  person: { flexDirection: "row", alignItems: "center", gap: space.x2, maxWidth: "100%" },
  cell: { paddingVertical: space.x2 },
  dotted: { flexDirection: "row", alignItems: "center", gap: space.x2, maxWidth: "100%" },
  phoneAnswer: { flexDirection: "column", alignItems: "flex-start", gap: space.x2, minHeight: layout.minTouchTarget + space.x4 },
  phoneName: { fontSize: touchType.ui, fontWeight: "600" },
  types: { flexDirection: "row", flexWrap: "wrap", gap: space.x3, marginVertical: space.x3 },
  frequency: { paddingHorizontal: space.x1 },
  choice: { minHeight: space.x8 + space.x1, paddingHorizontal: space.x2, justifyContent: "center", alignItems: "flex-start" },
  selected: { color: colors.pickInk, fontWeight: "600" },
  pickers: { flexDirection: "row", gap: space.x2, padding: space.x2, marginTop: space.x1,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
});
