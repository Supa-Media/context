/**
 * One step of a project's lifecycle in its panel: a line that says who and when, and, opened, its details and what the
 * reader may do to it. A status is plain words with its pencil mark, never a pill, box or dot (the UI/UX guide, sections
 * 2 and 7).
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button, space, StatusWords, Text, TextField, TextLink, useThemedStyles, type Colors } from "@context/sdk/screens";
import { dueWords, isClosedStep, type LifecycleStep } from "./logic/lifecycle";
import { isGraphStep, SET_ASIDE, shortAt, STATE_WORD, stepDetails, stepWho } from "./logic/stepWords";
import type { StepActions } from "./logic/useLifecycleSheet";

interface StepLineProps {
  readonly step: LifecycleStep;
  /** The step is open. */
  readonly current: boolean;
  /** It runs with the verification step before or after it. */
  readonly sideBySide: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onOpen: (path: string) => void;
  /** A phone: the line is a 44pt target. */
  readonly phone: boolean;
  readonly now: number;
  /** The whole project is parked, deferred or in the backlog. */
  readonly paused: boolean;
  /** Null for a step nothing can be done to, or a reader who may not. */
  readonly actions: StepActions | null;
}

export function StepLine({ step, current, sideBySide, expanded, onToggle, onOpen, phone, now, paused, actions }: StepLineProps) {
  const styles = useThemedStyles(makeStyles);
  const { state } = step;
  const id = `lifecycle-step-${step.id}`;
  const failed = state === "failed";
  const stopped = failed || state === "blocked";
  const closed = isClosedStep(step);
  const who = stepWho(step, current);
  const due = paused ? null : dueWords(step, now);
  const heard = state === "waiting" && current && !isGraphStep(step) ? "active" : state;
  return (
    <View style={styles.step} testID={id}>
      <Pressable
        onPress={onToggle}
        role="button"
        accessibilityLabel={failed ? `${step.step}, failed` : undefined}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        style={[styles.line, phone && styles.lineTap]}
      >
        {stopped ? (
          <StatusWords tone="blocked" numberOfLines={failed ? 2 : 1} style={styles.stopped} testID={`${id}-${state}`}>
            {failed ? `${step.step} failed` : step.blocked_by ? `${step.step} · ${step.blocked_by}` : step.step}
          </StatusWords>
        ) : null}
        {failed ? null : (
          <Text
            variant="meta"
            numberOfLines={1}
            accessibilityLabel={`${step.step}, ${STATE_WORD[heard]}`}
            style={[styles.name, current && styles.open, (state === "done" || state === "skipped" || (!closed && !current)) && styles.muted]}
          >
            {stopped ? "" : step.step}
            {who === "" ? null : <Text variant="meta" style={styles.who}>{` · ${who}`}</Text>}
          </Text>
        )}
        {sideBySide && !closed && !phone ? <When words="side by side" testID="lifecycle-side-by-side" /> : null}
        {due === null ? null : due.overdue ? (
          <StatusWords tone="waiting" style={styles.overdueBox} textStyle={styles.overdue} testID={`${id}-overdue`}>
            overdue
          </StatusWords>
        ) : (
          <When words={due.words} testID={`${id}-due`} />
        )}
        {state === "done" && step.at !== "" ? <When words={shortAt(step.at)} /> : null}
        {SET_ASIDE[state] === undefined ? null : <When words={SET_ASIDE[state]} {...(state === "parked" ? { testID: `${id}-parked` } : {})} />}
      </Pressable>
      {expanded ? (
        <View style={styles.details} testID={`lifecycle-details-${step.id}`}>
          {stepDetails(step, { current, paused }).map(({ label, words, file }) => (
            <Text key={label} variant="meta" style={styles.detail}>
              <Text variant="meta" style={styles.muted}>{`${label} `}</Text>
              {file == null ? words : <TextLink label={`${words} ↗`} onPress={() => onOpen(file)} />}
            </Text>
          ))}
          {actions === null || failed || state === "parked" ? null : <Actions step={step} actions={actions} phone={phone} />}
        </View>
      ) : null}
    </View>
  );
}

function When({ words, testID }: { words: string; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text variant="meta" style={styles.when} {...(testID === undefined ? {} : { testID })}>
      {words}
    </Text>
  );
}

const ASKS = {
  skip: { label: "Why skip it?", placeholder: "Why skip it? (required)", save: "onSkip" },
  block: { label: "What blocks it?", placeholder: "What blocks it?", save: "onBlock" },
} as const;

/** The open step's actions (the Dec 7 mock in projects/project-lifecycle): Skip and Blocked ask for a reason first, saved by Enter; a blocked step has Unblock. */
function Actions({ step, actions, phone }: { step: LifecycleStep; actions: StepActions; phone: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const [asking, setAsking] = useState<keyof typeof ASKS | null>(null);
  const [words, setWords] = useState("");
  const [saving, setSaving] = useState(false);
  const button = { kind: "quiet", size: phone ? "lg" : "sm" } as const;
  if (asking !== null && step.state !== "blocked") {
    const ask = ASKS[asking];
    const save = async () => {
      if (words.trim() === "" || saving) return;
      setSaving(true);
      const saved = await actions[ask.save](step, words);
      setSaving(false);
      if (!saved) return;
      setAsking(null);
      setWords("");
    };
    return (
      <View style={styles.ask} testID={`lifecycle-ask-${asking}`}>
        <TextField
          label={ask.label}
          labelHidden
          size={button.size}
          placeholder={ask.placeholder}
          value={words}
          onChangeText={setWords}
          onSubmitEditing={() => void save()}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === "Escape") setAsking(null);
          }}
          returnKeyType="done"
          autoFocus
          editable={!saving}
          containerStyle={styles.askField}
          testID="lifecycle-reason"
        />
        <Text variant="meta" style={styles.muted}>
          Enter to save
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.acts} testID={`lifecycle-actions-${step.id}`}>
      {step.state === "blocked" ? (
        <Button {...button} label="Unblock" onPress={() => actions.onUnblock(step)} accessibilityLabel={`Unblock ${step.step}`} testID="lifecycle-unblock" />
      ) : (
        <>
          <Button {...button} label="Skip" onPress={() => setAsking("skip")} accessibilityLabel={`Skip ${step.step}`} testID="lifecycle-skip" />
          <Button {...button} label="Blocked" onPress={() => setAsking("block")} accessibilityLabel={`Mark ${step.step} blocked`} testID="lifecycle-block" />
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    step: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26 },
    lineTap: { minHeight: 44 },
    name: { flex: 1, minWidth: 0, color: colors.text },
    open: { fontWeight: "600" },
    // Muted words only: the step track above already crosses done steps out (Mock Verifier, #528).
    muted: { color: colors.chromeMuted },
    stopped: { alignSelf: "center", flexShrink: 1, minWidth: 0 },
    who: { color: colors.text2 },
    when: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    overdue: { color: colors.warnText },
    overdueBox: { alignSelf: "center" },
    details: { gap: space.x1, paddingBottom: space.x2 },
    detail: { color: colors.text2 },
    acts: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, paddingTop: space.x1 },
    ask: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingTop: space.x1 },
    askField: { flex: 1, minWidth: 0 },
  });
