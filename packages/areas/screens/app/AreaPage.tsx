/** One area's number, the people who spoke about it, and the related notes. */
import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View, type TextInput } from "react-native";
import {
  areasType, BackButton, Button, fonts, Icon, layout, pointerType, PressRow, space, SwipeChoice, Text, TextField,
  TextLink, touchType, useThemedStyles, type Colors,
} from "@context/sdk/screens";
import type { AreaPageProps } from "./contract";
import { AreaBar, AreaTape, AreaTitle, groupNames, SIDE_WIDTH, useLanding, useSave, Weeks } from "./parts";

const LINE_HEIGHT = 7 * space.x8 + space.x2;
const PHONE_LINE_HEIGHT = LINE_HEIGHT - layout.minTouchTarget;

export function AreaPage(page: AreaPageProps) {
  const styles = useThemedStyles(makeStyles);
  const { area, compact, draw, checkIns, projects, others, onAddNumber, onAddCheckIn, onBack, onEdit, onSay } = page;
  const { name, folder, part, good, number, line, standing: { state, quiet, since } } = area;
  const landing = useLanding(folder);
  const [width, setWidth] = useState(0);
  const stacked = compact || (width > 0 && width < layout.noteColumn);
  const hasSide = !!(others.length || onAddNumber || checkIns.length || onAddCheckIn || projects?.length);
  const ring = <draw.Ring seed={folder} state={state} part={part} size={compact ? space.x7 : space.x5} />;
  const status = (
    <Text style={styles.muted} testID="area-page-state">
      {quiet || groupNames[state]}{state === "slipping" && since ? ` since ${since}` : null}
    </Text>
  );
  return (
    <View {...landing} style={styles.page} testID="area-page" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <AreaBar compact={compact}>
        {compact ? (
          <View style={styles.grow}><BackButton to="Areas" onPress={onBack} touch testID="area-back" /></View>
        ) : (
          <>
            {ring}
            <View style={[styles.grow, styles.heading]}>
              <Text role="heading" style={styles.title}>{name}</Text>
              {status}
            </View>
          </>
        )}
        {onEdit ? (
          <View>
            {compact ? <TextLink style={styles.touchLink} label="Edit" onPress={onEdit} testID="area-page-edit" />
              : <Button label="Edit" kind="quiet" onPress={onEdit} testID="area-page-edit" />}
          </View>
        ) : null}
      </AreaBar>
      <View style={styles.columns}>
        <View style={styles.grow}>
          <ScrollView key={`reading-${folder}`} contentContainerStyle={[styles.content, compact && styles.phone]}>
            {compact ? (
              <View style={styles.phoneTitle}>
                <View>{ring}</View>
                <AreaTitle compact>{name}</AreaTitle>
              </View>
            ) : null}
            {good ? (
              <Text testID="area-page-good" style={[styles.good, compact && styles.phoneGood]}>{good}</Text>
            ) : onEdit ? (
              <TextLink style={compact ? styles.touchLink : undefined} testID="area-add-good" label="What does good look like?" onPress={onEdit} />
            ) : null}
            {number || state !== "quiet" || compact ? (
              <View style={styles.heading}>
                {number || state !== "quiet" ? <AreaTape area={area} draw={draw} /> : null}
                {compact ? status : null}
              </View>
            ) : null}
            {line && number ? (
              <draw.Line {...line} seed={folder} state={state} height={compact ? PHONE_LINE_HEIGHT : LINE_HEIGHT}
                aim={number.aim} faces={facesOnLine(page, line.days)} />
            ) : !number && area.weeks.length ? <Weeks area={area} draw={draw} compact={compact} /> : null}
            <Answers {...page} />
            {stacked && hasSide ? <Related {...page} /> : null}
          </ScrollView>
          <Say key={folder} folder={folder} drafts={page.drafts} onSay={onSay} compact={compact} />
        </View>
        {!hasSide ? <View testID="area-page-side" /> : !stacked ? (
          <ScrollView key={folder} style={styles.side} contentContainerStyle={styles.sideContent}>
            <Related {...page} />
          </ScrollView>
        ) : null}
      </View>
    </View>
  );
}

/** Choose the latest three comments before looking for their dates on the line. */
function facesOnLine({ said, dayOf }: AreaPageProps, days: readonly string[]) {
  return said.filter((answer) => answer.words.trim()).slice(0, 3).flatMap((answer) => {
    const day = dayOf(answer.at);
    const at = day ? days.lastIndexOf(day) : -1;
    return at === -1 ? [] : [{ at, who: answer.by }];
  });
}

function Answers({ said, compact, label, dayOf, draw }: AreaPageProps) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View testID="area-page-said" style={styles.answers}>
      {!said.length ? <Text style={styles.muted}>Nobody has checked in yet.</Text> : null}
      {said.map(({ id, by, at, standing, words, rest }) => (
        <View key={id} style={styles.answer} testID={`area-said-${id}`}>
          <draw.Face who={by} size={space.x8} />
          <View style={styles.grow}>
            <View style={styles.byline}>
              <Text style={[styles.bold, compact && styles.touch]}>{label(by)}</Text>
              <Text style={styles.meta}>{dayOf(at)}</Text>
              {standing ? (
                <View style={styles.mark}>
                  <draw.Ring seed={id} state={standing === "Good" ? "fine" : "slipping"} part={standing === "Good" ? 1 : 0.5} size={space.x4} />
                  <Text style={styles.meta}>{standing}</Text>
                </View>
              ) : null}
            </View>
            {words ? <Text style={[styles.words, compact && styles.touch]}>{words}</Text> : null}
            {rest.map(({ ask, value }, index) => (
              <View key={index} style={styles.extra}>
                <Text style={styles.muted}>{ask}</Text>
                <Text style={[styles.words, compact && styles.touch]}>{value}</Text>
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

function Related({ area, draw, compact, others, checkIns, projects, onAddNumber, onAddCheckIn, onCheckInNote, onProject }: AreaPageProps) {
  const styles = useThemedStyles(makeStyles);
  const heading = (name: string) => <Text role="heading" style={[styles.bold, compact && styles.touch]}>{name}</Text>;
  const facts = (title: string, detail: string) => (
    <View style={styles.grow}>
      <Text style={[styles.fact, compact && styles.touch]}>{title}</Text>
      {detail ? <Text style={styles.meta}>{detail}</Text> : null}
    </View>
  );
  const add = (id: string, label: string, onPress: (() => void) | null) => onPress ? (
    <PressRow testID={id} accessibilityLabel={label} style={styles.add} hoverStyle={styles.hover} onPress={onPress}>
      <Icon name="plus" size={space.x4} />
      <Text style={[styles.muted, compact && styles.touch]}>{label}</Text>
    </PressRow>
  ) : null;

  return (
    <View testID="area-page-side" style={styles.groups}>
      {others.length || onAddNumber ? (
        <View>
          {heading(others.length ? "Also watching" : "Numbers")}
          {others.map(({ name, words, state }) => (
            <View key={name} style={styles.row} accessible accessibilityLabel={`${name}, ${groupNames[state].toLowerCase()}. ${words}`}>
              <draw.Ring seed={name} state={state} part={state === "fine" ? 1 : state === "quiet" ? 0 : 0.5} size={space.x5} />
              {facts(name, words)}
            </View>
          ))}
          {add("area-add-number", "Add a number", onAddNumber)}
        </View>
      ) : null}
      {checkIns.length || onAddCheckIn ? (
        <View>
          {heading("Check-ins")}
          {checkIns.map(({ folder, when, asks }) => (
            <PressRow key={folder} testID={`area-check-in-${folder}`} style={styles.row} hoverStyle={styles.hover}
              accessibilityLabel={`${when}. ${asks}`} onPress={() => onCheckInNote(folder)}>
              {facts(when, asks)}
            </PressRow>
          ))}
          {add("area-add-check-in", "Add a check-in", onAddCheckIn)}
        </View>
      ) : null}
      {projects?.length ? (
        <View>
          {heading("Projects")}
          {projects.map(({ folder, name, words }) => (
            <PressRow key={folder} testID={`area-project-${folder}`} style={styles.row} hoverStyle={styles.hover}
              accessibilityLabel={`${name}. ${words}`} onPress={() => onProject(folder)}>
              {facts(name, words)}
            </PressRow>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Say({ compact, onSay, folder, drafts }: { compact: boolean; folder: string } & Pick<AreaPageProps, "onSay" | "drafts">) {
  const styles = useThemedStyles(makeStyles);
  const [standing, setStanding] = useState(drafts.get(folder)?.standing ?? null);
  const [words, setWords] = useState(drafts.get(folder)?.words ?? "");
  // The first keystroke or choice fixes which question the writer is answering.
  const [reply, setReply] = useState<AreaPageProps["onSay"]>(() => drafts.has(folder) ? onSay : null);
  const { saving, save, problem, setProblem } = useSave();
  const input = useRef<TextInput>(null);
  useEffect(() => {
    if (standing || words) drafts.set(folder, { standing, words });
    else drafts.delete(folder);
  }, [drafts, folder, standing, words]);
  // The field can't be typed in while its words are on their way, which drops the keyboard. Give it back.
  const sent = useRef(false);
  useEffect(() => {
    if (saving || !sent.current) return;
    sent.current = false;
    input.current?.focus();
  }, [saving]);
  if (!onSay && !reply) return null;
  async function send() {
    if (saving || !onSay) return;
    if (!standing || !reply) {
      setProblem("Pick Good or Slipping first.");
      return;
    }
    sent.current = true;
    if (await save(() => reply(standing, words.trim()))) {
      // Also when somebody has moved on to another area meanwhile: it is said, not half written.
      drafts.delete(folder);
      setReply(null);
      setStanding(null);
      setWords("");
    }
  }
  return (
    <View testID="area-say" accessibilityLabel="How’s it going?" style={[styles.say, compact && styles.phoneSay]}>
      <View style={styles.choices} role="radiogroup" accessibilityLabel="How’s it going?">
        <Text style={styles.muted}>How’s it going?</Text>
        {(["Good", "Slipping"] as const).map((choice) => (
          <SwipeChoice key={choice} testID={`area-say-${choice}`} radio label={choice} on={standing === choice}
            style={compact && styles.target} disabled={saving || !onSay}
            onPress={() => { setReply(() => reply ?? onSay); setStanding(choice); setProblem(null); }} />
        ))}
      </View>
      <View style={styles.entry}>
        <TextField label="What’s happening?" labelHidden placeholder="What’s happening?" value={words}
          onChangeText={(next) => {
            setReply(() => next || standing ? reply ?? onSay : null);
            setWords(next);
          }} editable={!saving && !!onSay} size="lg" ref={input} blurOnSubmit={false} onSubmitEditing={send} testID="area-say-words"
          style={styles.input} />
        {/* TextField's trailing decoration ignores presses. Keep the button beside the field. */}
        <Button label="Send" kind="icon" icon={(props) => <Icon name="arrowUp" {...props} />}
          disabled={!standing || saving || !onSay} onPress={send} size={compact ? "lg" : "md"} testID="area-say-send" style={styles.send} />
      </View>
      {!onSay ? <Text role="alert" variant="error">That check-in changed. Copy your words before leaving.</Text>
        : problem ? <Text role="alert" variant="error">{problem}</Text> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({
  page: { flex: 1, minWidth: 0, backgroundColor: colors.noteSheet },
  grow: { flex: 1, minWidth: 0 },
  columns: { flex: 1, minHeight: 0, flexDirection: "row" },
  content: { paddingVertical: space.x6, paddingHorizontal: layout.notePadX, gap: space.x4 },
  phone: { paddingHorizontal: space.x4, paddingTop: space.x2 },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x3, minWidth: 0 },
  title: { fontSize: areasType.value, fontWeight: "600", flexShrink: 1 },
  phoneTitle: { flexDirection: "row", alignItems: "center", gap: space.x2, minWidth: 0 },
  good: { fontFamily: fonts.reading, fontSize: pointerType.h2, lineHeight: space.x8, maxWidth: layout.noteColumn },
  phoneGood: { fontSize: touchType.body, lineHeight: space.x6, color: colors.text2 },
  muted: { fontSize: pointerType.ui, color: colors.muted },
  answers: { gap: space.x5, marginTop: space.x2 },
  answer: { flexDirection: "row", gap: space.x3 },
  byline: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
  mark: { flexDirection: "row", alignItems: "center", gap: space.x1 },
  meta: { fontSize: pointerType.meta, color: colors.muted },
  bold: { fontWeight: "600", fontSize: pointerType.ui },
  words: { fontSize: areasType.value, lineHeight: touchType.h2 },
  target: { minHeight: layout.minTouchTarget },
  touchLink: { fontSize: touchType.ui, paddingVertical: space.x3, lineHeight: space.x5 },
  touch: { fontSize: touchType.ui, lineHeight: space.x6 },
  extra: { marginTop: space.x1, gap: space.x2, flexDirection: "row", alignItems: "baseline", flexWrap: "wrap" },
  side: { width: SIDE_WIDTH, flexGrow: 0, flexShrink: 0, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  sideContent: { padding: space.x6 },
  groups: { gap: space.x6 },
  row: { minHeight: space.x6 * 2, flexDirection: "row", alignItems: "center", gap: space.x2, paddingVertical: space.x1,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  fact: { fontSize: pointerType.ui, lineHeight: space.x5 },
  hover: { backgroundColor: colors.rowSelected },
  add: { flexDirection: "row", alignItems: "center", minHeight: layout.minTouchTarget, gap: space.x2 },
  say: { paddingHorizontal: layout.notePadX, paddingTop: space.x2, paddingBottom: space.x5,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: space.x2 },
  phoneSay: { paddingHorizontal: space.x4, paddingBottom: space.x8 },
  entry: { justifyContent: "center" },
  input: { paddingRight: layout.minTouchTarget + space.x2 },
  send: { position: "absolute", right: space.x1 },
  choices: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x4 },
});
