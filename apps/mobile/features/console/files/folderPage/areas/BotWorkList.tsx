/**
 * What a bot on Tex's system is working on: its panel's Work section (SUPA-367; the brief's third mock). One flat row an item,
 * what waits on a person first; a press opens it in place on its steps and what can be done: answer it, say it looks
 * good, stop it, start it again. Built from `ListRow` and `StatusWords` (UI guide, sections 3 and 7).
 *
 * Someone else's bot is read here and not changed. The gateway decides again.
 */

import { useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../../../app/frame";
import { Button } from "../../../../design/components/Button";
import { EmptyState } from "../../../../design/components/EmptyState";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { ListGroup, ListRow } from "../../../../design/components/ListRow";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { RowText } from "./RowText";
import { pullLink, workFact, workStatus, workSummary, type WorkAct, type WorkItem } from "./botWork";

export interface BotWorkListProps {
  bot: string;
  items: readonly WorkItem[];
  /** Its person, who may answer, stop and approve. */
  mayAct: boolean;
  /** Answers why it didn't happen, or null. */
  act: (id: string, what: WorkAct) => Promise<string | null>;
  /** Told when an open item holds the view's one solid button (UI guide section 3), and false when it closes. */
  onSolid?: (on: boolean) => void;
  now?: number;
}

export function BotWorkList({ bot, items, mayAct, act, onSolid, now = Date.now() }: BotWorkListProps) {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState<string | null>(null);
  const solid = mayAct && items.some((each) => each.id === open && each.state === "review");
  const tell = useRef(onSolid);
  tell.current = onSolid;
  useEffect(() => {
    tell.current?.(solid);
    return () => tell.current?.(false);
  }, [solid]);
  if (items.length === 0) return <EmptyState headline="Nothing in progress" detail={`Work you give ${bot} shows up here.`} testID="bot-work-empty" />;
  return (
    <View testID="bot-work">
      <Text variant="treeMeta" role="status" style={styles.muted} testID="bot-work-summary">
        {workSummary(items)}
      </Text>
      <ListGroup>
        {items.map((item) => {
          const status = workStatus(item);
          const on = open === item.id;
          const name = item.name === "" ? "Untitled work" : item.name;
          return (
            <View key={item.id}>
              <ListRow
                title={name}
                sub={workFact(item, now)}
                side={<StatusWords tone={status.tone}>{status.words}</StatusWords>}
                label={[name, workFact(item, now), status.words].filter((each) => each !== "").join(", ")}
                expanded={on}
                onPress={() => setOpen(on ? null : item.id)}
                testID={`bot-work-${item.id}`}
              />
              {on ? <Inside item={item} mayAct={mayAct} act={(what) => act(item.id, what)} /> : null}
            </View>
          );
        })}
      </ListGroup>
    </View>
  );
}

function Inside({ item, mayAct, act }: { item: WorkItem; mayAct: boolean; act: (what: WorkAct) => Promise<string | null> }) {
  const styles = useThemedStyles(makeStyles);
  const size = densityFor(useWindowDimensions().width) === "compact" ? "lg" : "md";
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [text, setText] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const send = async (what: WorkAct) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const why = await act(what);
    if (!mounted.current) return;
    setBusy(false);
    setProblem(why);
    if (why === null) setText("");
  };
  const reply = () => (text.trim() === "" ? undefined : void send({ do: "answer", text: text.trim() }));
  const pull = pullLink(item.pr);
  const button = (label: string, what: WorkAct, kind: "primary" | "quiet" = "quiet") => <Button key={label} label={label} kind={kind} size={size} disabled={busy} onPress={() => void send(what)} testID={`bot-work-${item.id}-${label.toLowerCase().replace(/\s+/g, "-")}`} />;
  return (
    <View style={styles.inside} testID={`bot-work-${item.id}-open`}>
      {item.say === null ? null : <RowText style={styles.say}>{item.say}</RowText>}
      {item.steps.length === 0 ? null : (
        <View>
          {item.steps.map((step, index) => (
            <View key={index} style={styles.step} accessibilityLabel={`${step.state === "done" ? "Done" : step.state === "doing" ? "Now" : "To do"}: ${step.text}`}>
              {step.state === "done" ? <Icon name="check" size={12} /> : step.state === "doing" && item.state === "working" ? <Icon name="touch" size={12} /> : <View style={styles.mark} />}
              <Text variant="meta" style={[styles.stepText, step.state === "done" && styles.stepDone]}>
                {step.text}
              </Text>
            </View>
          ))}
        </View>
      )}
      {item.say === null && item.steps.length === 0 ? <Text variant="meta" style={styles.muted}>No steps yet.</Text> : null}
      {pull === null ? null : <TextLink label={pull.label} accessibilityLabel={`Open the pull request, ${pull.label}`} onPress={() => void Linking.openURL(pull.url)} testID={`bot-work-${item.id}-pull`} />}
      {!mayAct ? null : item.state === "waiting" ? (
        <>
          {item.options.length === 0 ? null : <View style={styles.acts}>{item.options.map((option) => button(option, { do: "answer", text: option }))}</View>}
          <View style={styles.answer}>
            <TextField label={item.options.length === 0 ? "Your answer" : "Another answer"} size={size === "lg" ? "lg" : "md"} containerStyle={styles.field} value={text} onChangeText={setText} onSubmitEditing={reply} editable={!busy} testID={`bot-work-${item.id}-answer`} />
            {/* `Button` places itself at the start, so the row can only line it up with the field through a box. */}
            <View>
              <Button label="Send" kind="quiet" size={size} disabled={busy || text.trim() === ""} onPress={reply} testID={`bot-work-${item.id}-send`} />
            </View>
          </View>
        </>
      ) : (
        <View style={styles.acts}>
          {item.state === "review" ? [button("Looks good", { do: "approve" }, "primary"), button("Reopen", { do: "restart" })] : item.state === "working" ? button("Stop", { do: "stop" }) : button(item.state === "done" ? "Reopen" : "Start again", { do: "restart" })}
        </View>
      )}
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    muted: { color: colors.muted },
    problem: { color: colors.critText },
    // In line with the row's own words, which `ListRow` sets 12 in from its hover fill.
    inside: { gap: space.x3, paddingHorizontal: 12, paddingBottom: space.x4 },
    say: { color: colors.text },
    step: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingVertical: 3 },
    stepText: { color: colors.text, flexShrink: 1 },
    stepDone: { color: colors.muted, textDecorationLine: "line-through" },
    mark: { width: 12 },
    acts: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    answer: { flexDirection: "row", alignItems: "flex-end", gap: space.x2 },
    field: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  });
