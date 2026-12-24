/**
 * "How it runs" for a bot on Tex's system (SUPA-367; the brief's first mock): what answers, which plan, which computer,
 * and whether it may only run on its person's computers. Each row opens in place under it, with "Applies on next reply",
 * Cancel and Save, as the bot runner's rows do (`BotRunRows.tsx`); the switch changes at once. Every change is card lines
 * (`answersEdit`), so an agent makes the same change by writing the card.
 */

import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Switch } from "../../../../design/components/Switch";
import { Text } from "../../../../design/components/Text";
import { layout, radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { PropertyChanges } from "../useFolderPage";
import { CLOUD, OWN_PLAN, PLANS, PLAN_WORDS, TEX_MODELS, answersEdit, answersOf, answersWords, backupWords, onComputer, ownComputers, placeChoices, notInCloudYet, placeWords, problemWords, type AnswersPatch, type OwnComputer, type Plan } from "./botAnswers";
import { EditFoot, Note, Ways } from "./RunParts";

type RowId = "with" | "plan" | "place";

export interface BotAnswersRowsProps {
  bot: string;
  /** The card's front matter. */
  props: Record<string, unknown>;
  /** Its person's computers: undefined while read, null when they couldn't be. */
  computers: readonly OwnComputer[] | null | undefined;
  /** Someone else's bot: each row reads its value and opens nothing. */
  readOnly: boolean;
  /** Writes the card's lines; answers why not, or null. */
  write: (changes: PropertyChanges) => Promise<string | null>;
  /** Told while a row is open: its Save is then the view's one solid button. */
  onEditing?: (open: boolean) => void;
}

export function BotAnswersRows({ bot, props, computers, readOnly, write, onEditing }: BotAnswersRowsProps) {
  const styles = useThemedStyles(makeStyles);
  const touch = densityFor(useWindowDimensions().width) === "compact";
  const answers = answersOf(props);
  const [open, setOpen] = useState<RowId | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const tell = useRef(onEditing);
  tell.current = onEditing;
  const editing = open !== null;
  useEffect(() => {
    tell.current?.(editing);
    return () => tell.current?.(false);
  }, [editing]);

  const save = async (patch: AnswersPatch) => {
    if (busy) return;
    const changes = answersEdit(props, patch);
    setBusy(true);
    const why = changes.length === 0 ? null : await write(changes);
    setBusy(false);
    setProblem(why);
    if (why === null) setOpen(null);
  };
  const toggle = (id: RowId, value: string) => {
    setProblem(null);
    setDraft(value);
    setOpen(open === id ? null : id);
  };

  const row = (id: RowId, label: string, value: string, chosen: string, editor: React.ReactNode, patch: () => AnswersPatch) => {
    if (readOnly) {
      return (
        <View key={id} style={[styles.row, touch && styles.touch]} testID={`bot-answers-${id}`}>
          <Text variant="tree" style={styles.label}>{label}</Text>
          <Text variant="tree" style={styles.value} numberOfLines={1}>{value}</Text>
        </View>
      );
    }
    const on = open === id;
    return (
      <View key={id}>
        <Pressable
          role="button"
          aria-expanded={on}
          accessibilityLabel={`${label}, ${value}, change`}
          onPress={() => toggle(id, chosen)}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, touch && styles.touch, (on || hovered) && styles.rowOn, on && styles.rowOpen]}
          testID={`bot-answers-${id}`}
        >
          <Text variant="tree" style={styles.label}>{label}</Text>
          <Text variant="tree" style={styles.value} numberOfLines={1}>{value}</Text>
        </Pressable>
        {on ? (
          <View style={styles.editor} testID={`bot-answers-${id}-open`}>
            {editor}
            {problem === null ? null : <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text>}
            <EditFoot touch={touch} busy={busy} note="Applies on next reply" onCancel={() => setOpen(null)} onSave={() => (draft === "" ? setProblem("Choose one first.") : void save(patch()))} testID={`bot-answers-${id}`} />
          </View>
        ) : null}
      </View>
    );
  };

  const own = answers.with === "own";
  /** Said while choosing, before it is saved: this plan on Context cloud. */
  const cloudNote = (plan: Plan | null | undefined, place: string | null) => {
    const words = place === CLOUD ? notInCloudYet(plan ?? null) : null;
    return words === null ? null : <Note testID="bot-answers-not-in-cloud">{words}</Note>;
  };
  const next = readOnly ? null : backupWords(answers, bot, computers);
  const broken = readOnly ? null : problemWords(answers.problems);
  return (
    <View testID="bot-answers">
      <Text variant="treeMeta" style={styles.group}>How it runs</Text>
      {row(
        "with",
        "Answers with",
        answersWords(answers, !readOnly),
        answers.with ?? "",
        <>
          <Ways label="Answers with" options={[{ id: "tex", label: TEX_MODELS }, { id: "own", label: OWN_PLAN }]} value={draft} onPick={setDraft} testID="bot-answers-with" />
          {draft === "" ? null : <Note>{draft === "tex" ? `${TEX_MODELS} answer. Nothing to set up.` : "Your own Claude, Codex or Antigravity plan answers."}</Note>}
        </>,
        () => ({ with: draft === "tex" ? "tex" : "own" }),
      )}
      {own
        ? row("plan", "Plan", answers.plan === null ? "Not chosen" : PLAN_WORDS[answers.plan], answers.plan ?? "", <><Ways label="Plan" options={PLANS.map((each) => ({ id: each as string, label: PLAN_WORDS[each] }))} value={draft} onPick={setDraft} testID="bot-answers-plan" />{cloudNote(PLANS.find((each) => each === draft), answers.place)}</>, () => ({ plan: PLANS.find((each) => each === draft)! }))
        : null}
      {own
        ? row(
            "place",
            "Computer",
            placeWords(answers.place, computers, !readOnly),
            answers.place ?? "",
            <>
              <Ways label="Computer" options={placeChoices(answers.place, computers)} value={draft} onPick={setDraft} testID="bot-answers-place" />
              {cloudNote(answers.plan, draft)}
              {computers !== null && computers !== undefined && ownComputers(computers).length === 0 ? <Note>You have no computer connected yet.</Note> : null}
            </>,
            () => ({ place: draft }),
          )
        : null}
      {/* Also drawn when its card asks for it but names no computer, so it can always be turned off. */}
      {onComputer(answers) || (own && answers.onlyMine) ? (
        <View style={[styles.row, touch && styles.touch]} testID="bot-answers-only">
          <Text variant="tree" style={styles.label}>{readOnly ? "Only run on their computers" : "Only run on my computers"}</Text>
          {readOnly ? <Text variant="tree" style={styles.value}>{answers.onlyMine ? "On" : "Off"}</Text> : <View><Switch label="Only run on my computers" value={answers.onlyMine} disabled={busy} onValueChange={(onlyMine) => void save({ onlyMine })} testID="bot-answers-only-switch" /></View>}
        </View>
      ) : null}
      {next === null ? null : <View style={styles.next}><Note testID="bot-answers-next">{next}</Note></View>}
      {broken === null ? null : <View style={styles.next}><Note warn testID="bot-answers-broken">{broken}</Note></View>}
      {problem !== null && open === null ? <Text variant="treeMeta" role="alert" style={styles.problem}>{problem}</Text> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    group: { color: colors.text2, fontWeight: "600", paddingTop: space.x1, paddingBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    touch: { minHeight: layout.minTouchTarget },
    rowOn: { backgroundColor: colors.chipFill },
    rowOpen: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
    label: { flexGrow: 1, flexShrink: 0 },
    value: { color: colors.text, flexShrink: 1, maxWidth: "62%", textAlign: "right" },
    editor: { gap: space.x3, paddingTop: space.x1, paddingBottom: space.x3, paddingHorizontal: space.x2, marginHorizontal: -space.x2, marginBottom: space.x1, backgroundColor: colors.chipFill, borderBottomLeftRadius: radii.sm, borderBottomRightRadius: radii.sm },
    next: { paddingTop: space.x1, paddingBottom: space.x2 },
    problem: { color: colors.critText },
  });
