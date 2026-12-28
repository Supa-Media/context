/**
 * One ask in the Needs you list, with its actions: Answer, Later (`LaterMenu.tsx`), and Can't do this with a reason whoever asked reads.
 * An answer to the reader's own ask is accepted in one press, or asked again. A pointer sees
 * them over the row as it passes; a finger opens them from the row's "more" key. Each opens a box under the row, so an
 * ask is settled without leaving the list. A row can also be picked, to close several at once (`AskFoot.tsx`).
 */

import { memo, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { pageOnComputer } from "../../../app/density";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Menu } from "../../../design/components/Menu";
import { anchorFromEvent } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { TextLink } from "../../../design/components/TextLink";
import { focusFromKeyboard } from "../../../design/focusModality";
import { space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { lookedWords } from "../data/looked";
import { END_WORDS, endsOfAsk } from "../data/ends";
import { backDay, backWords } from "../data/later";
import type { AskRow, MailParty, PeopleMap } from "../data/types";
import { namesOf, sameSides, useBotCards } from "../data/names";
import { askedWords, dueWords, nameOf, owesWords, pageName, rowTime } from "../data/words";
import { Composer } from "./Composer";
import { ChatFace } from "./Faces";
import { laterItems, untilOf, WhenBox, type LaterItem } from "./LaterMenu";
import { keepFocus } from "./keepFocus";
import { useMailLook } from "./look";
import { MailRow } from "./MailRow";
import { PickMark } from "./Picking";
import type { AskActs, AskKind } from "./useAskActs";
import { WhyBox } from "./WhyBox";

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
  /** `peopleKnown()`: the row's names can change when this does. */
  known: unknown;
  acts: AskActs;
  onAsk: (ask: AskRow, parties: MailParty[]) => void;
  onExpect: (thread: string) => void;
}

/** Drawn again only when what it is given changes: a press on one ask, or on a chat, leaves the others as they are. */
export const AskLine = memo(AskLineRow, (was, is) =>
  (Object.keys(is) as (keyof AskLineProps)[]).every((each) => (each === "parties" ? sameSides(was.parties, is.parties) : Object.is(was[each], is[each]))),
);

function AskLineRow({ ask, mine, parties, people, me, now, on, narrow, acts, onAsk, onExpect }: AskLineProps) {
  useBotCards();
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const [when, setWhen] = useState<{ anchor: Anchor | undefined } | null>(null);
  const [marked, setMarked] = useState(false);
  const [room, setRoom] = useState(0);
  const holder = useRef<View>(null);
  const [menu, setMenu] = useState<{ anchor: Anchor | undefined } | null>(null);
  const names = namesOf(parties, ask.title ?? null);
  const title = ask.topic !== "" || ask.note === null ? ask.topic : pageName(ask.note);
  const where = ask.by === "assignee" ? "assigned to you" : ask.by === "line" ? "on this page" : ask.source === "comment" ? "in a comment" : ask.source === "review" ? "in a review" : "";
  const late = ask.overdue && ask.due_at !== null;
  const back = ask.back_at ?? null;
  // One put off says when it is back, and nothing else until then.
  const note = mine && back === null ? lookedWords(ask) : null;
  const says = ask.answer !== undefined || ask.excerpt !== undefined && ask.thread !== null && ask.from !== me ? askedWords(ask, people) : null;
  const words = back !== null ? backWords(back, now) : !mine ? `${late ? `${dueWords(ask.due_at!, now)}. ` : ""}${owesWords(ask, me, people)}` : late ? dueWords(ask.due_at!, now) : says !== null ? says : names === "" ? where.charAt(0).toUpperCase() + where.slice(1) : where === "" ? names : `${names}, ${where}`;
  // What kind of ask it is comes first: an approval holds something up until it is answered.
  const said = [ask.approval && back === null ? "Approval" : null, note?.words].filter(Boolean).join(". ") || null;
  // On a phone or beside a thread the line has said it, and needs the room.
  const time = back === null ? rowTime(ask.since, now) : look.compact || narrow ? "" : backDay(back, now);
  const ends = endsOfAsk(ask, me);
  const settles = ends !== null;
  const accepts = ends === "accept";
  const pointer = !look.compact && pageOnComputer();
  // Its thread is open beside the list, with a box of its own to answer in.
  const beside = on && narrow && ask.thread !== null;
  const box = acts.at?.ask !== ask.ask || (beside && acts.at.kind === "answer") ? null : acts.at.kind;
  // A line of a page, or a page given to somebody, has no comment to answer in: it is answered on the page. So is a
  // finished project that isn't done: its status goes back there.
  const answers = ask.by !== "finished" && (ends === "cant" || ends === "accept") && !beside;
  const reply = ends === "accept" ? "Ask again" : "Answer";
  const close = ends === null ? "" : ends === "done" ? "Done" : END_WORDS[ends].label;
  /** Accepted or taken back in one press; the others say why first. */
  const end = () => {
    if (ends !== "accept" && ends !== "take_back") return acts.open(ask.ask, "close");
    // One asked in a comment has no topic here: its row is what is accepted.
    if (ask.thread === null || ask.chat === null) return acts.endRow(ask, ends);
    acts.markDone([ask.thread], ask.chat, null, ends);
  };
  const asker = ask.from === "" || ask.from === me ? null : nameOf(ask.from, people);
  const picking = acts.picked.size > 0;
  const picked = acts.picked.has(ask.ask);
  const shown = pointer && box === null && !picking && (over || focused || when !== null || menu !== null);
  const lit = on || picked || (shown && over);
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
  const face = parties.length === 0 ? <View style={styles.page}><Icon name="file" size={20} /></View> : <ChatFace parties={parties} size={36} ground={lit ? colors.surface3 : colors.noteSheet} />;
  const key = (kind: AskKind, label: string) => {
    // One solid key in view: a thread open beside the list has its own.
    const first = !narrow && kind === (accepts ? "close" : "answer") && ends !== "take_back" && acts.at === null;
    return <Button size="sm" kind={first ? "primary" : "quiet"} label={label} accessibilityLabel={`${label}: ${title}`} onPress={() => (kind === "answer" ? acts.open(ask.ask, kind) : end())} style={first ? styles.middle : styles.key} testID={`${id}-${kind}`} />;
  };
  /** What can be done to it, in a menu: from a finger, and beside a thread, where the row has no room for every key. */
  const more = <Button kind="icon" size={pointer ? "sm" : "lg"} label={`What to do with ${title}`} tip="More" hasPopup="menu" expanded={menu !== null} onPress={(event) => setMenu({ anchor: anchorFromEvent(event) })} style={pointer ? styles.key : { width: look.key, height: look.key }} icon={({ color }) => <Icon name="more" size={look.icon} color={color} />} testID={`${id}-more`} />;
  const endId: "ask-done" | "ask-accept" | "ask-take-back" | "ask-cant" = ends === null || ends === "done" ? "ask-done" : ends === "accept" ? "ask-accept" : ends === "take_back" ? "ask-take-back" : "ask-cant";
  const put = (pick: LaterItem) => (pick === "custom" ? acts.open(ask.ask, "when") : acts.later([ask], untilOf(pick, acts.now())));
  return (
    <View
      ref={holder}
      onPointerEnter={(event) => event.nativeEvent.pointerType !== "touch" && setOver(true)}
      onPointerLeave={() => setOver(false)}
    >
      <View>
        <MailRow title={title} line={words} waiting={mine && late && back === null} note={said} why={note?.why ?? null} time={shown ? "" : time} lines={(look.compact && says !== null && !late) || ((look.compact || narrow) && late && !mine && ask.progress === true) ? 2 : 1} on={lit} narrow={narrow} room={!settles || picking ? 0 : !pointer ? look.key - space.x2 : shown ? room : 0} face={face} label={[title, names, words === names ? null : words, said === null || note?.why == null ? said : `${said}: ${note.why}`, time].filter(Boolean).join(". ")} onPress={picking && settles ? () => acts.pick(ask.ask) : () => onAsk(ask, parties)} onIntent={() => ask.thread !== null && onExpect(ask.thread)} testID={id} />
        {!settles || (!pointer && !picking) ? null : (
          <View style={[styles.mark, narrow && styles.markNarrow]}>
            <PickMark label={title} picked={picked} shown={picking || (over && box === null)} ground={lit ? colors.surface3 : colors.noteSheet} focused={marked} onFocused={setMarked} onPress={() => (acts.pick(ask.ask), keepFocus(`${id}-pick`, `${id}-more`))} testID={`${id}-pick`} />
          </View>
        )}
        {!settles || box !== null || picking ? null : pointer ? (
          // Always there for the keyboard, which shows them by reaching them.
          <View style={[styles.keys, narrow && styles.keysNarrow, shown ? null : styles.away]} onLayout={(event) => setRoom(Math.ceil(event.nativeEvent.layout.width))} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
            {accepts ? key("close", close) : null}
            {answers && !(narrow && accepts) ? key("answer", reply) : null}
            {narrow && mine ? more : !mine ? null : (
              <Button size="sm" label="Later" accessibilityLabel={`Later: ${title}`} hasPopup="menu" expanded={when !== null} icon={({ size, color }) => <Icon name="clock" size={size} color={color} />} onPress={(event) => setWhen({ anchor: anchorFromEvent(event) })} style={styles.key} testID={`${id}-when`} />
            )}
            {accepts || (narrow && mine) ? null : key("close", close)}
          </View>
        ) : (
          <View style={[styles.more, narrow && styles.moreNarrow]}>
            {more}
          </View>
        )}
      </View>
      {menu === null ? null : (
        <Menu<"ask-answer" | "ask-later" | typeof endId | "select" | LaterItem>
          items={[
            ...(accepts && !pointer ? [{ id: endId, label: close, testID: `${id}-close` }] : []),
            ...(answers && !(pointer && !accepts) ? [{ id: "ask-answer" as const, label: reply, testID: `${id}-answer` }] : []),
            ...(mine ? [{ id: "ask-later" as const, label: "Later", items: laterItems(back !== null, acts.now()), testID: `${id}-when` }] : []),
            ...(accepts ? [] : [{ id: endId, label: close, testID: `${id}-close` }]),
            { id: "select", label: "Select", testID: `${id}-select` },
          ]}
          anchor={menu.anchor}
          onSelect={(kind) => (kind === "select" ? (acts.pick(ask.ask), keepFocus(`${id}-pick`)) : kind === "ask-answer" ? acts.open(ask.ask, "answer") : kind === "ask-later" ? undefined : kind === "ask-done" || kind === "ask-accept" || kind === "ask-take-back" || kind === "ask-cant" ? end() : put(kind))}
          onDismiss={() => setMenu(null)}
        />
      )}
      {when === null ? null : <Menu<LaterItem> items={laterItems(back !== null, acts.now())} anchor={when.anchor} onSelect={put} onDismiss={() => {
        setWhen(null);
        // Passing over the menu counted as passing over the row.
        setOver(false);
      }} />}
      {box === null ? null : (
        <View style={[styles.box, narrow && styles.boxNarrow]} testID={`${id}-box`}>
          {box === "answer" ? <AnswerBox ask={ask} asker={asker} acts={acts} /> : box === "when" ? <WhenBox back={back} clock={acts.now} onPick={(until) => acts.later([ask], until)} onNotNow={acts.shut} /> : <CloseBox ask={ask} cant={ends === "cant"} asker={asker} acts={acts} />}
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
  const again = ask.answer !== undefined;
  const label = asker === null ? (again ? "Ask again" : "Answer") : again ? `Ask ${asker} again` : `Answer ${asker}`;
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
        problem={acts.problem(ask.ask, "answer")}
        onSend={() => acts.send(ask, "answer", asker)}
      />
      <View style={styles.row}>
        <TextLink label="Not now" onPress={acts.shut} testID="agent-mail-ask-not-now" />
      </View>
    </>
  );
}

function CloseBox({ ask, cant, asker, acts }: BoxProps & { cant: boolean }) {
  return (
    <WhyBox
      words={acts.words(ask.ask, "close")}
      onWords={(words) => acts.write(ask.ask, "close", words)}
      label={cant ? "Why can’t you do this?" : "Why is it done?"}
      hint={asker === null ? "Kept with the ask." : `${asker} reads this.`}
      action={cant ? "Send" : "Mark done"}
      onClose={() => acts.send(ask, "close", asker)}
      onNotNow={acts.shut}
      problem={acts.problem(ask.ask, "close")}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
    // In the middle of the row, whose own margin is under it.
    keys: { position: "absolute", right: 0, top: 0, bottom: space.x1, alignItems: "center", flexDirection: "row", gap: space.x2 },
    keysNarrow: { right: space.x3 },
    // Over the row's own hover ground, so the words behind never show through.
    key: { alignSelf: "center", backgroundColor: colors.surface },
    middle: { alignSelf: "center" },
    away: { opacity: 0, pointerEvents: "none" },
    // Over the face, which it takes the place of.
    mark: { position: "absolute", left: 0, top: space.x3 + 3 },
    markNarrow: { left: space.x3, top: 13 },
    more: { position: "absolute", right: -space.x3, top: space.x1 },
    moreNarrow: { right: 0, top: 2 },
    // In line with the row's words, past its face.
    box: { paddingLeft: 36 + space.x3, paddingTop: space.x2, paddingBottom: space.x3, gap: space.x3 },
    boxNarrow: { paddingLeft: space.x3, paddingRight: space.x3 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x4 },
  });
