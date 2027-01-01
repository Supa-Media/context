/**
 * What others closed for the reader: who closed each ask, why, by which rule, and Reopen. A row opened again stays in
 * its place and says so, and offers its rule, so one that is wrong can be put right there and then.
 */

import { Fragment, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { EmptyState } from "../../../../design/components/EmptyState";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { UndoLine } from "../../../../design/components/UndoLine";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { pageOnComputer } from "../../../../app/density";
import { opens, type ClosedAsks, type ClosedPicks, type Reopened } from "../data/closed";
import type { ClosedRow, MailParty, PeopleMap } from "../data/types";
import { clockAt, closedLine, dayAt, reopenedLine } from "../data/words";
import { makeStyles as appStyles } from "./appStyles";
import { Loading } from "../../../../design/components/Loading";
import { BackKey, Bar, DidNotLoad, Head, listInset, Waiting } from "./Bits";
import { ChatFace } from "./Faces";
import { useMailLook } from "./look";
import type { PageLink } from "./MailWords";
import { Picking, PickMark } from "./Picking";

/** How long a closed ask and its receipt are kept (`obligations.js` `OBLIGATIONS_KEPT_MS`). */
const KEPT = "What was handled is listed for 30 days.";

/** The way in, from Asks: there with nothing left to answer too. */
export function ToClosed({ fresh, onPress }: { fresh: number; onPress: () => void }) {
  const look = useMailLook();
  return <TextLink label={fresh > 0 ? `Handled for you: ${fresh}` : "Handled for you"} onPress={onPress} style={{ fontSize: look.sub, alignSelf: "center", paddingVertical: look.compact ? 13 : 0 }} testID="agent-mail-to-closed" />;
}

export function ClosedBar({ onBack, picks, status }: { onBack: () => void; picks: ClosedPicks; status: ReactNode }) {
  const styles = useThemedStyles(appStyles);
  const look = useMailLook();
  return (
    <Bar style={styles.middleBar}>
      <BackKey to="Needs you" onPress={onBack} testID="agent-mail-closed-back" />
      <Text role="heading" aria-level={1} style={[styles.name, { fontSize: look.row }]}>Handled for you</Text>
      <View style={styles.grow} />
      {/* With some picked, Clear in the bar below ends it. */}
      {look.compact && picks.picked.size === 0 ? <TextLink label={picks.picking ? "Cancel" : "Select"} onPress={picks.picking ? picks.clear : picks.start} style={{ fontSize: look.sub, paddingVertical: 13 }} testID="agent-mail-closed-select" /> : null}
      {status}
    </Bar>
  );
}

/** Under the list: what is picked and its Reopen, else what opening several came to. */
export function ClosedFoot({ picks }: { picks: ClosedPicks }) {
  const styles = useThemedStyles(makeStyles);
  const { compact } = useMailLook();
  const count = picks.picked.size;
  if (count > 0) return <Picking count={count} acts={[{ label: `Reopen ${count} ask${count === 1 ? "" : "s"}`, onPress: picks.openPicked, testID: "agent-mail-picking-reopen" }]} onClear={picks.clear} />;
  return picks.said === null ? null : <UndoLine message={picks.said} touch={compact} style={styles.footSaid} testID="agent-mail-closed-said" />;
}

export function ClosedForYou({
  closed,
  picks,
  me,
  now,
  open,
  narrow,
  onAsk,
  onReopen,
  onRule,
  onRetry,
}: {
  closed: ClosedAsks;
  picks: ClosedPicks;
  me: string;
  now: number;
  /** What is beside the list: a thread, or the ask whose page it is. */
  open: string | null;
  narrow: boolean;
  onAsk: (row: ClosedRow, parties: MailParty[]) => void;
  onReopen: (ask: string) => void;
  onRule: (page: PageLink) => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const { rows, people } = closed;
  if (rows === null) return closed.failed ? <DidNotLoad place="pane" what="This list" retry={onRetry} /> : <Loading words="Loading" place="pane" />;
  if (rows.length === 0) return <EmptyState icon="checkCircle" headline="Nothing closed" detail="When a bot closes an ask for you, it shows here with the reason, and you can reopen it." testID="agent-mail-closed-none" />;
  const inset = narrow ? space.x3 : 0;
  /** Beside a day, while rows are picked: the rest of that day. */
  const all = (day: string) => {
    const left = rows.filter((row) => dayAt(row.at, now) === day && opens(row, closed.reopened[row.ask]) && !picks.picked.has(row.ask)).map((row) => row.ask);
    return !picks.picking || left.length === 0 ? null : <TextLink label="Select all" accessibilityLabel={`Select all, ${day}`} onPress={() => picks.pickAll(left)} style={{ fontSize: look.meta }} testID="agent-mail-closed-select-all" />;
  };
  return (
    <>
      {rows.map((row, index) => {
        const day = dayAt(row.at, now);
        const parties = row.with !== undefined && row.with.length > 0 ? row.with : [partyOf(row.from, people)];
        const on = open !== null && (open === row.thread || open === row.ask);
        return (
          <Fragment key={row.ask}>
            {index > 0 && day === dayAt(rows[index - 1]!.at, now) ? null : <Head words={day} first={index === 0} inset={inset} end={all(day)} />}
            <ClosedAsk row={row} parties={parties} me={me} people={people} time={clockAt(row.at)} on={on} narrow={narrow} how={closed.reopened[row.ask]} picks={picks} onPress={() => onAsk(row, parties)} onReopen={() => onReopen(row.ask)} onRule={onRule} />
          </Fragment>
        );
      })}
      {closed.failed ? <DidNotLoad what="The rest" retry={onRetry} /> : closed.loading && closed.next !== null ? <Loading style={listInset} words="Loading more" /> : null}
      {closed.next === null ? <Text style={[styles.muted, styles.kept, { fontSize: look.meta, paddingHorizontal: inset }]}>{KEPT}</Text> : null}
    </>
  );
}

const partyOf = (id: string, people: PeopleMap): MailParty => people[id] ?? { id, name: "Someone", seat: "", kind: "bot" };

function ClosedAsk({ row, parties, me, people, time, on, narrow, how, picks, onPress, onReopen, onRule }: { row: ClosedRow; parties: MailParty[]; me: string; people: PeopleMap; time: string; on: boolean; narrow: boolean; how: Reopened | undefined; picks: ClosedPicks; onPress: () => void; onReopen: () => void; onRule: (page: PageLink) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const [over, setOver] = useState(false);
  const [marked, setMarked] = useState(false);
  const pointer = !look.compact && pageOnComputer();
  const can = opens(row, how);
  const picked = picks.picked.has(row.ask);
  const lit = on || picked;
  const size = narrow ? look.row : look.body;
  const sub = narrow ? look.sub : look.compact ? look.sub + 1 : look.row;
  // Whole once its page is open: a thread shows where it was closed and why, a page does not.
  const why = closedLine(row, me, people);
  const rule = row.rule;
  const again = row.reopened ?? (how?.state === "open" ? { by: me, reason: null } : null);
  const openRule = rule?.path == null ? null : () => onRule({ path: rule.path!, href: "", title: rule.name });
  const small = { fontSize: sub, lineHeight: 21 };
  // Words where a link was or beside one stand as tall as it, so the rows under them stay where they are.
  const beside = [small, look.compact ? styles.touch : styles.beside];
  return (
    <View onPointerEnter={(event) => event.nativeEvent.pointerType !== "touch" && setOver(true)} onPointerLeave={() => setOver(false)} testID={`agent-mail-closed-ask-${row.ask}`}>
      {picked ? <View pointerEvents="none" style={[styles.whole, narrow && styles.wholeNarrow]} /> : null}
      <PressRow accessibilityLabel={[row.topic, why, again === null ? null : reopenedLine(again, me, people), again?.reason, rule === null ? null : `${rule.company ? "By the company rule" : "By your rule"}: ${rule.name}`, time].filter(Boolean).join(". ")} onPress={picks.picking && can ? () => picks.pick(row.ask) : onPress} selected={lit} radius={radii.tile} style={[styles.row, narrow && styles.rowNarrow]} hoverStyle={styles.on} selectedStyle={styles.on} testID={`agent-mail-closed-open-${row.ask}`}>
        <View style={styles.face}><ChatFace parties={row.from === "" ? parties : [partyOf(row.from, people)]} size={36} ground={lit ? colors.surface3 : colors.noteSheet} /></View>
        <View style={styles.words}>
          <Text numberOfLines={1} style={[styles.title, { fontSize: size, lineHeight: 23 }]}>{row.topic}</Text>
          <Text numberOfLines={on && row.thread === null ? undefined : look.compact ? 3 : 2} style={[styles.muted, small]}>{why}</Text>
        </View>
        <Text style={[styles.muted, { fontSize: look.meta, lineHeight: 23 }]}>{time}</Text>
      </PressRow>
      {!can || (!pointer && !picks.picking) ? null : (
        <View style={[styles.mark, narrow && styles.markNarrow]}>
          <PickMark label={row.topic} picked={picked} shown={picks.picking || over} ground={lit || over ? colors.surface3 : colors.noteSheet} focused={marked} onFocused={setMarked} onPress={() => picks.pick(row.ask)} testID={`agent-mail-closed-pick-${row.ask}`} />
        </View>
      )}
      <View style={[styles.under, narrow && styles.underNarrow]}>
        {again !== null && again.by !== me ? (
          // Pushed back on by whoever still needs it: the one line here that asks for something.
          <View style={styles.back} testID={`agent-mail-reopened-${row.ask}`}>
            <Waiting words={reopenedLine(again, me, people)} size={sub} />
            {again.reason === null ? null : <Text numberOfLines={3} style={[styles.said, small]}>{again.reason}</Text>}
          </View>
        ) : again !== null ? (
          <Text role="status" style={[styles.said, beside]} testID={`agent-mail-reopened-${row.ask}`}>{reopenedLine(again, me, people)}</Text>
        ) : how?.state === "opening" ? (
          <Text role="status" style={[styles.muted, beside]}>Opening again</Text>
        ) : (
          <>
            {how?.state === "failed" ? <Waiting words={how.problem} size={sub} /> : null}
            {picks.picking ? (
              // The bar below reopens what is picked; the link's place is kept, so no row moves.
              <Text aria-hidden style={[beside, styles.away]}>{how?.state === "failed" ? "Try again" : "Reopen"}</Text>
            ) : (
              <TextLink label={how?.state === "failed" ? "Try again" : "Reopen"} accessibilityLabel={`Reopen ${row.topic}`} onPress={onReopen} style={[small, look.compact && styles.touch]} testID={`agent-mail-reopen-${row.ask}`} />
            )}
          </>
        )}
        {rule === null ? null : openRule === null ? (
          <Text numberOfLines={1} style={[styles.muted, styles.rule, beside]}>{rule.company ? "By a company rule" : `By a rule since removed: ${rule.name}`}</Text>
        ) : again !== null ? (
          <TextLink label={rule.company ? "See the company rule" : "Change the rule"} accessibilityLabel={`${rule.company ? "See the company rule" : "Change the rule"}: ${rule.name}`} onPress={openRule} style={[small, look.compact && styles.touch]} testID={`agent-mail-closed-rule-${row.ask}`} />
        ) : (
          <Text style={[styles.muted, styles.rule, beside]}>
            {rule.company ? "By the company rule " : "By your rule "}
            <TextLink label={rule.name} accessibilityLabel={`Open the rule: ${rule.name}`} onPress={openRule} style={small} testID={`agent-mail-closed-rule-${row.ask}`} />
          </Text>
        )}
      </View>
    </View>
  );
}

/** Under the row's words: past its face and the gap beside it. */
const WORDS = 36 + space.x3;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", gap: space.x3, marginHorizontal: -space.x4, paddingTop: space.x3, paddingBottom: space.x1, paddingHorizontal: space.x4, borderRadius: radii.tile },
    rowNarrow: { marginHorizontal: 0, paddingTop: 10, paddingHorizontal: space.x3 },
    on: { backgroundColor: colors.surface3 },
    face: { marginTop: 3 },
    words: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontWeight: "600" },
    muted: { color: colors.muted },
    said: { color: colors.text2 },
    under: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x4, paddingLeft: WORDS, marginBottom: space.x1 },
    underNarrow: { paddingLeft: WORDS + space.x3, paddingRight: space.x3 },
    back: { flexGrow: 1, flexShrink: 1, flexBasis: "100%", gap: space.x1, paddingTop: space.x1, paddingBottom: space.x3 },
    rule: { flexShrink: 1, minWidth: 0 },
    beside: { paddingVertical: 8 },
    touch: { paddingVertical: 11 },
    mark: { position: "absolute", left: 0, top: space.x3 + 3 },
    markNarrow: { left: space.x3, top: 13 },
    whole: { position: "absolute", top: 0, bottom: 0, left: -space.x4, right: -space.x4, borderRadius: radii.tile, backgroundColor: colors.surface3 },
    wholeNarrow: { left: 0, right: 0 },
    away: { opacity: 0 },
    footSaid: { alignSelf: "center", paddingHorizontal: space.x4, paddingVertical: space.x2 },
    kept: { marginTop: space.x5, lineHeight: 18 },
  });
