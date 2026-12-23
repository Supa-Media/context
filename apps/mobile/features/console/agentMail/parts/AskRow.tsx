/**
 * One ask in the Asks list, with its two actions: Answer, and Close with a reason whoever asked reads. A pointer sees
 * them over the row as it passes; a finger opens them from the row's "more" key. Each opens a box under the row, so an
 * ask is settled without leaving the list.
 */

import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { pageOnComputer } from "../../../app/density";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { TextField } from "../../../design/components/Input";
import { Menu } from "../../../design/components/Menu";
import { anchorFromEvent } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { TextLink } from "../../../design/components/TextLink";
import { focusFromKeyboard } from "../../../design/focusModality";
import { space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import type { AskRow, MailParty, PeopleMap } from "../data/types";
import { namesOf } from "../data/names";
import { dueWords, nameOf, pageName, rowTime } from "../data/words";
import { Composer } from "./Composer";
import { ChatFace } from "./Faces";
import { useMailLook } from "./look";
import { MailRow } from "./MailRow";
import type { AskActs, AskKind } from "./useAskActs";

export interface AskLineProps {
  ask: AskRow;
  /** It waits on the reader. */
  mine: boolean;
  parties: MailParty[];
  people: PeopleMap;
  me: string;
  now: number;
  on: boolean;
  narrow: boolean;
  /** One more line of plain grey words. */
  note?: string | null;
  acts: AskActs;
  onPress: () => void;
  onIntent?: () => void;
}

const LONGEST = 200;

export function AskLine({ ask, mine, parties, people, me, now, on, narrow, note = null, acts, onPress, onIntent }: AskLineProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const [room, setRoom] = useState(0);
  const holder = useRef<View>(null);
  const [menu, setMenu] = useState<{ anchor: Anchor | undefined } | null>(null);
  const names = namesOf(parties, ask.title ?? null);
  const title = ask.topic !== "" || ask.note === null ? ask.topic : pageName(ask.note);
  const where = ask.by === "assignee" ? "assigned to you" : ask.by === "line" ? "on this page" : ask.source === "comment" ? "in a comment" : ask.source === "review" ? "in a review" : "";
  const late = ask.overdue && ask.due_at !== null;
  const words = !mine ? `Waiting on ${nameOf(ask.waiting_on, people)}` : late ? dueWords(ask.due_at!, now) : names === "" ? where.charAt(0).toUpperCase() + where.slice(1) : where === "" ? names : `${names}, ${where}`;
  // What kind of ask it is comes first: an approval holds something up until it is answered.
  const said = [ask.approval ? "Approval" : null, note].filter(Boolean).join(". ") || null;
  const time = rowTime(ask.since, now);
  const settles = ask.settles !== false;
  const pointer = !look.compact && pageOnComputer();
  // Its thread is open beside the list, with a box of its own to answer in.
  const beside = on && narrow && ask.thread !== null;
  const box = acts.at?.ask !== ask.ask || (beside && acts.at.kind === "answer") ? null : acts.at.kind;
  // A line of a page, or a page given to somebody, has no comment to answer in: it is answered on the page.
  const answers = ask.by == null && !beside;
  const asker = ask.from === "" || ask.from === me ? null : nameOf(ask.from, people);
  const shown = pointer && box === null && (over || focused);
  const id = `agent-mail-ask-${ask.ask}`;
  const wanted = acts.next?.ask === ask.ask ? acts.next : null;
  useEffect(() => {
    if (wanted === null) return;
    acts.arrived();
    if (Platform.OS !== "web") return;
    // The keyboard goes back to the key it pressed; a pointer's place is the row, so no key is left showing.
    const key = pointer ? `${id}-${wanted.from}` : `${id}-more`;
    const at = (name: string) => (holder.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>(`[data-testid="${name}"]`);
    ((wanted.from !== null && focusFromKeyboard() ? at(key) : null) ?? at(id))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each time the keyboard is sent here.
  }, [wanted]);
  const face = parties.length === 0 ? <View style={styles.page}><Icon name="file" size={20} color={colors.muted} /></View> : <ChatFace parties={parties} size={36} ground={on ? colors.surface3 : colors.noteSheet} />;
  const key = (kind: AskKind, label: string) => (
    <Button size="sm" label={label} accessibilityLabel={`${label}: ${title}`} onPress={() => acts.open(ask.ask, kind)} style={styles.key} testID={`${id}-${kind}`} />
  );
  return (
    <View
      ref={holder}
      onPointerEnter={(event) => event.nativeEvent.pointerType !== "touch" && setOver(true)}
      onPointerLeave={() => setOver(false)}
    >
      <View>
        <MailRow title={title} line={words} waiting={mine && late} note={said} time={shown ? "" : time} on={on || (shown && over)} narrow={narrow} room={!settles ? 0 : !pointer ? look.key - space.x2 : shown ? room : 0} face={face} label={[title, names, words === names ? null : words, said, time].filter(Boolean).join(". ")} onPress={onPress} onIntent={onIntent} testID={id} />
        {!settles || box !== null ? null : pointer ? (
          // Always there for the keyboard, which shows them by reaching them.
          <View style={[styles.keys, narrow && styles.keysNarrow, shown ? null : styles.away]} onLayout={(event) => setRoom(Math.ceil(event.nativeEvent.layout.width))} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
            {answers ? key("answer", "Answer") : null}
            {key("close", "Close")}
          </View>
        ) : (
          <View style={[styles.more, narrow && styles.moreNarrow]}>
            <Button kind="icon" size="lg" label={`Answer or close: ${title}`} hasPopup="menu" expanded={menu !== null} onPress={(event) => setMenu({ anchor: anchorFromEvent(event) })} style={{ width: look.key, height: look.key }} icon={({ color }) => <Icon name="more" size={look.icon} color={color} />} testID={`${id}-more`} />
          </View>
        )}
      </View>
      {menu === null ? null : (
        <Menu<AskKind>
          items={[
            ...(answers ? [{ id: "answer" as const, label: "Answer", testID: `${id}-answer` }] : []),
            { id: "close", label: "Close", testID: `${id}-close` },
          ]}
          anchor={menu.anchor}
          onSelect={(kind) => acts.open(ask.ask, kind)}
          onDismiss={() => setMenu(null)}
        />
      )}
      {box === null ? null : (
        <View style={[styles.box, narrow && styles.boxNarrow]} testID={`${id}-box`}>
          {box === "answer" ? <AnswerBox ask={ask} asker={asker} acts={acts} /> : <CloseBox ask={ask} asker={asker} acts={acts} />}
        </View>
      )}
    </View>
  );
}

interface BoxProps {
  ask: AskRow;
  /** Who reads it, by name. */
  asker: string | null;
  acts: AskActs;
}

function AnswerBox({ ask, asker, acts }: BoxProps) {
  const styles = useThemedStyles(makeStyles);
  const label = asker === null ? "Answer" : `Answer ${asker}`;
  return (
    <>
      <Composer
        subject={false}
        focus
        draft={{ subject: "", words: acts.words(ask.ask, "answer") }}
        onDraft={({ words }) => acts.write(ask.ask, "answer", words)}
        placeholder={label}
        label={label}
        note={null}
        onEscape={acts.shut}
        onSend={() => acts.send(ask, "answer", asker)}
      />
      <View style={styles.row}>
        <TextLink label="Not now" onPress={acts.shut} testID="agent-mail-ask-not-now" />
      </View>
    </>
  );
}

function CloseBox({ ask, asker, acts }: BoxProps) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const words = acts.words(ask.ask, "close");
  const close = async () => {
    if (sending) return;
    if (words.trim() === "") return setProblem("Say why in a few words.");
    setSending(true);
    setProblem(null);
    const said = await acts.send(ask, "close", asker);
    setSending(false);
    setProblem(said);
  };
  return (
    <>
      <TextField
        label="Why close it?"
        hint={asker === null ? "Kept with the ask." : `${asker} reads this.`}
        error={problem ?? undefined}
        size="md"
        autoFocus
        value={words}
        maxLength={LONGEST}
        editable={!sending}
        returnKeyType="done"
        onChangeText={(next) => {
          setProblem(null);
          acts.write(ask.ask, "close", next);
        }}
        onKeyPress={(event) => {
          if (event.nativeEvent.key !== "Escape") return;
          event.preventDefault();
          acts.shut();
        }}
        onSubmitEditing={() => void close()}
        testID="agent-mail-ask-why"
      />
      <View style={styles.row}>
        <Button kind="primary" size={look.compact ? "lg" : "md"} label={sending ? "Closing" : "Close ask"} disabled={sending} onPress={() => void close()} testID="agent-mail-ask-close" />
        <TextLink label="Not now" onPress={acts.shut} testID="agent-mail-ask-not-now" />
      </View>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
    keys: { position: "absolute", right: 0, top: space.x3, flexDirection: "row", gap: space.x2 },
    keysNarrow: { right: space.x3, top: 10 },
    // Over the row's own hover ground, so the words behind never show through.
    key: { backgroundColor: colors.surface },
    away: { opacity: 0, pointerEvents: "none" },
    more: { position: "absolute", right: -space.x3, top: space.x1 },
    moreNarrow: { right: 0, top: 2 },
    // In line with the row's words, past its face.
    box: { paddingLeft: 36 + space.x3, paddingBottom: space.x3, gap: space.x3 },
    boxNarrow: { paddingLeft: space.x3, paddingRight: space.x3 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x4 },
  });
