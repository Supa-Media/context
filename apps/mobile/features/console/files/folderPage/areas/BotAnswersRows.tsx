/**
 * "How it runs" for a bot on Tex's system (SUPA-367; the brief's first mock): what answers, which plan, which computer,
 * and whether it may only run on its person's computers. Each row opens in place under it, with "Applies on next reply",
 * Cancel and Save, as the bot runner's rows do (`BotRunRows.tsx`); the switch changes at once. Every change is card lines
 * (`answersEdit`), so an agent makes the same change by writing the card.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Switch } from "../../../../design/components/Switch";
import { Text } from "../../../../design/components/Text";
import { layout, radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { PropertyChanges } from "../useFolderPage";
import {
  canRunFlash,
  CLOUD,
  OWN_PLAN,
  PLANS,
  PLAN_WORDS,
  STILL_IN_CLOUD,
  TEX_MODELS,
  answersEdit,
  answersOf,
  answersWords,
  backupWords,
  onComputer,
  ownComputers,
  placeChoices,
  notInCloudYet,
  placeWords,
  problemWords,
  type AnswersPatch,
  type OwnComputer,
  type Plan,
} from "./botAnswers";
import { DEFAULT_MODEL } from "@context/shared/src/botRunner.cjs";
import { RowText } from "./RowText";
import { EditFoot, Note, Ways, OptionRows } from "./RunParts";

type RowId = "with" | "plan" | "place" | "provider";

export interface BotAnswersRowsProps {
  flash?: boolean;
  hasEnvironment?: boolean;
  access?: React.ReactNode;
  bot: string;
  /** The card's front matter. */
  props: Record<string, unknown>;
  /** Its person's computers: undefined while read, null when they couldn't be. */
  computers: readonly OwnComputer[] | null | undefined;
  /** Someone else's bot: each row reads its value and opens nothing. */
  readOnly: boolean;
  /** Writes the card's lines; answers why not, or null. */
  write: (changes: PropertyChanges) => Promise<string | null>;
}

export function BotAnswersRows({ flash, hasEnvironment, access, bot, props, computers, readOnly, write }: BotAnswersRowsProps) {
  const styles = useThemedStyles(makeStyles);
  const touch = densityFor(useWindowDimensions().width) === "compact";
  const answers = answersOf(props);
  const legacy = flash && props.billing === "deepseek-key";
  const [open, setOpen] = useState<RowId | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const selected = ownComputers(computers).find((each) => each.id === answers.place);
  const unavailable =
    !onComputer(answers) || !selected
      ? "Choose one connected computer first."
      : !canRunFlash(selected)
        ? "Choose a dedicated Linux computer set up for bots."
        : !hasEnvironment
          ? "Choose an environment for the bot’s logins."
          : null;
  const save = async (patch: AnswersPatch | { provider: string }) => {
    if (busy || readOnly || ("provider" in patch && !["subscription", "openrouter-key"].includes(patch.provider))) return;
    if ("provider" in patch && patch.provider === "openrouter-key" && !flash && unavailable) {
      setProblem(unavailable);
      return;
    }
    if ("place" in patch && flash && !ownComputers(computers).some((item) => item.id === patch.place && canRunFlash(item))) {
      setProblem("Choose a dedicated computer or change provider first.");
      return;
    }
    const changes: PropertyChanges =
      "provider" in patch
        ? patch.provider === (flash ? props.billing : "subscription")
          ? []
          : patch.provider === "openrouter-key"
            ? [
                ["harness", "claude-code"],
                ["billing", "openrouter-key"],
                ["model", DEFAULT_MODEL.openrouter],
                ["only_my_computers", "on"],
                ["plan", null],
              ]
            : [
                ["harness", "claude-code"],
                ["billing", "subscription"],
                ["model", null],
              ]
        : answersEdit(props, patch);
    setBusy(true);
    const why = changes.length === 0 ? null : await write(changes).catch(() => "Couldn’t save. Try again.");
    setBusy(false);
    setProblem(why);
    if (why === null) setOpen(null);
  };
  const toggle = (id: RowId, value: string) => {
    if (busy) return;
    setProblem(null);
    setDraft(value);
    setOpen(open === id ? null : id);
  };

  const row = (id: RowId, label: string, value: string, chosen: string, editor: React.ReactNode, patch: () => AnswersPatch | { provider: string }) => {
    if (readOnly || (flash && id !== "place" && id !== "provider")) {
      return (
        <View key={id} style={[styles.row, touch && styles.touch]} testID={`bot-answers-${id}`}>
          <RowText label style={styles.label}>
            {label}
          </RowText>
          <RowText style={styles.value} numberOfLines={1}>
            {value}
          </RowText>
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
          <RowText label style={styles.label}>
            {label}
          </RowText>
          <RowText style={styles.value} numberOfLines={1}>
            {value}
          </RowText>
        </Pressable>
        {on ? (
          <View style={styles.editor} testID={`bot-answers-${id}-open`}>
            {editor}
            {draft !== chosen && id !== "provider" ? (
              <Note warn>
                {id === "place"
                  ? draft === CLOUD
                    ? "Moves to Context cloud and removes the computer restriction."
                    : "Moves the next run to this computer. Check login approval afterward."
                  : draft === "tex"
                    ? "Uses Tex’s models in Context cloud and removes the computer restriction."
                    : "Uses the selected subscription. An incompatible model returns to its default."}
              </Note>
            ) : null}
            {problem === null ? null : (
              <Text variant="treeMeta" role="alert" style={styles.problem}>
                {problem}
              </Text>
            )}
            <EditFoot
              touch={touch}
              busy={busy}
              note="Applies on next reply"
              onCancel={() => setOpen(null)}
              onSave={() => (draft === "" ? setProblem("Choose one first.") : void save(patch()))}
              testID={`bot-answers-${id}`}
            />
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
  // Also drawn when its card asks for it but names no computer, so it can always be turned off.
  const onlyRow = onComputer(answers) || (own && answers.onlyMine);
  const next = readOnly ? null : backupWords(answers, bot, computers);
  const broken = readOnly ? null : problemWords(answers.problems);
  return (
    <View testID="bot-answers">
      {own
        ? row(
            "place",
            "Computer",
            placeWords(answers.place, computers, !readOnly),
            answers.place ?? "",
            <>
              <Ways
                label="Computer"
                options={placeChoices(answers.place, computers).map((item) => ({ ...item, disabled: flash && !ownComputers(computers).some((each) => each.id === item.id && canRunFlash(each)) }))}
                value={draft}
                onPick={setDraft}
                testID="bot-answers-place"
              />
              {flash ? <Note>Flash requires a dedicated computer. Change Provider to use Context cloud.</Note> : cloudNote(answers.plan, draft)}
              {computers !== null && computers !== undefined && ownComputers(computers).length === 0 ? <Note>You have no computer connected yet.</Note> : null}
            </>,
            () => ({ place: draft }),
          )
        : null}
      {row(
        "with",
        flash ? "Model" : "Answers with",
        flash ? "DeepSeek Flash" : answersWords(answers, !readOnly),
        answers.with ?? "",
        <>
          <Ways
            label="Answers with"
            options={[
              { id: "tex", label: TEX_MODELS },
              { id: "own", label: OWN_PLAN },
            ]}
            value={draft}
            onPick={setDraft}
            testID="bot-answers-with"
          />
          {draft === "" ? null : <Note>{draft === "tex" ? `${TEX_MODELS} answer. Nothing to set up.` : "Your own Claude, Codex or Antigravity plan answers."}</Note>}
        </>,
        () => ({ with: draft === "tex" ? "tex" : "own" }),
      )}
      {own && !flash
        ? row(
            "plan",
            "Plan",
            answers.plan === null ? "Not chosen" : PLAN_WORDS[answers.plan],
            answers.plan ?? "",
            <>
              <Ways label="Plan" options={PLANS.map((each) => ({ id: each as string, label: PLAN_WORDS[each] }))} value={draft} onPick={setDraft} testID="bot-answers-plan" />
              {cloudNote(
                PLANS.find((each) => each === draft),
                answers.place,
              )}
            </>,
            () => ({ plan: PLANS.find((each) => each === draft)! }),
          )
        : null}
      {own && (flash || props.billing === "subscription" || props.billing === undefined)
        ? row(
            "provider",
            "Provider",
            legacy ? "Legacy" : flash ? "OpenRouter" : "Subscription",
            legacy ? "deepseek-key" : flash ? "openrouter-key" : "subscription",
            <>
              <OptionRows
                label="Provider"
                options={[
                  { id: "subscription", label: "Subscription", meta: flash ? "Claude" : "Your plan" },
                  { id: "openrouter-key", label: "OpenRouter", meta: "DeepSeek Flash", disabled: !flash && !!unavailable },
                ]}
                value={draft}
                onPick={setDraft}
                testID="bot-provider"
              />
              {unavailable ? <Note>{unavailable}</Note> : null}
              {draft === "openrouter-key" && !flash ? (
                <Note warn>Uses Claude Code with DeepSeek Flash. Runs only on your computers. Uses the environment’s OpenRouter key unless this bot has its own. Check Logins after saving.</Note>
              ) : null}
              {draft === "subscription" && flash ? <Note warn>Switches to your Claude subscription and its default model. Check Logins before starting.</Note> : null}
            </>,
            () => ({ provider: draft }),
          )
        : null}
      {access}
      {onlyRow ? (
        <View style={[styles.row, touch && styles.touch]} testID="bot-answers-only">
          <RowText label style={styles.label}>
            {readOnly ? "Only run on their computers" : "Only run on my computers"}
          </RowText>
          {readOnly ? (
            <RowText style={styles.value}>{answers.onlyMine ? "On" : "Off"}</RowText>
          ) : (
            <View>
              <Switch
                label="Only run on my computers"
                value={answers.onlyMine}
                disabled={busy || (flash && answers.onlyMine)}
                onValueChange={(onlyMine) => void save({ onlyMine })}
                testID="bot-answers-only-switch"
              />
            </View>
          )}
        </View>
      ) : null}
      {flash && !legacy ? <Note>OpenRouter bills per token. Claude Code runs the model without a Claude subscription.</Note> : null}
      {onlyRow && answers.onlyMine ? (
        <View style={styles.next}>
          <Note testID="bot-answers-cloud">{STILL_IN_CLOUD}</Note>
        </View>
      ) : null}
      {next === null ? null : (
        <View style={styles.next}>
          <Note testID="bot-answers-next">{next}</Note>
        </View>
      )}
      {broken === null ? null : (
        <View style={styles.next}>
          <Note warn testID="bot-answers-broken">
            {broken}
          </Note>
        </View>
      )}
      {problem !== null && open === null ? (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 36, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    touch: { minHeight: layout.minTouchTarget },
    rowOn: { backgroundColor: colors.chipFill },
    rowOpen: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
    label: { flexGrow: 1, flexShrink: 0 },
    value: { color: colors.text, flexShrink: 1, maxWidth: "62%", textAlign: "right" },
    editor: {
      gap: space.x3,
      paddingTop: space.x1,
      paddingBottom: space.x3,
      paddingHorizontal: space.x2,
      marginHorizontal: -space.x2,
      marginBottom: space.x1,
      backgroundColor: colors.chipFill,
      borderBottomLeftRadius: radii.sm,
      borderBottomRightRadius: radii.sm,
    },
    next: { paddingTop: space.x1, paddingBottom: space.x2 },
    problem: { color: colors.critText },
  });
