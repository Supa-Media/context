/** One thread: its subject, its messages, and the box to answer it. A page it links to opens over the messages. */

import { useRef, useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { botStateOf, troubleWords, useBotStates } from "../data/botState";
import type { HeldThread } from "../data/store";
import type { MailParty, PeopleMap } from "../data/types";
import { boxName } from "../data/groups";
import { namesOf, shownSides } from "../data/names";
import type { PageBody } from "../ports";
import { BackKey, CloseKey, MutedMark } from "./Bits";
import { BotLine } from "./BotLine";
import { Composer, type Draft } from "./Composer";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import { ChatFace } from "./Faces";
import { NoteContext } from "./filesPort";
import { ThreadPictures } from "./PictureShow";
import { useMailLook } from "./look";
import type { PageLink } from "./MailWords";
import { PagePane } from "./PagePane";
import { PhoneChatHead } from "./PhoneChatHead";
import { QuoteLayer } from "./QuoteLayer";
import { ThreadLog } from "./ThreadLog";
import { DROP_AREA } from "./useTakesFiles";

export function ThreadPane({
  held,
  parties,
  me,
  people,
  now,
  clock = Date.now,
  names,
  page,
  Page,
  draft,
  note,
  status,
  alone,
  onDraft,
  onNames,
  onBack,
  onHide,
  onOlder,
  onEnd,
  onRetry,
  onPage,
  onFull,
  onClose,
  onSend,
  offline,
  onUnsent,
  back = null,
  menu = null,
  chatMuted = false,
  foot = null,
}: {
  held: HeldThread | undefined;
  parties: MailParty[];
  me: string;
  people: PeopleMap;
  now: number;
  /** The time as it goes on, for what ends by itself while nothing else is drawn. */
  clock?: () => number;
  names: boolean;
  page: PageLink | null;
  Page: PageBody;
  draft: Draft;
  note: string | null;
  /** "Updating" or "Offline", on a phone. */
  status: ReactNode;
  /** Nothing is beside it, so it has a way back to its topics. */
  alone: boolean;
  onDraft: (draft: Draft) => void;
  onNames: () => void;
  onBack: () => void;
  onHide: () => void;
  onOlder: () => void;
  onEnd: () => void;
  onRetry: () => void;
  onPage: (page: PageLink | null) => void;
  onFull: (page: PageLink) => void;
  /** Marks it done, which also leaves it. */
  onClose: () => void;
  /** Null for a thread begun offline: it takes a reply once it has gone. */
  onSend: ((draft: Draft) => Promise<string | null>) | null;
  offline: boolean;
  /** What else can be done to it, in its •••. */
  menu?: ReactNode;
  /** The whole chat is muted, which a phone's head says as it does for the topic. */
  chatMuted?: boolean;
  /** What was just done in it, with its Undo, over the box to write in. */
  foot?: ReactNode;
  /** When its ask is back, where the reader put it off. */
  back?: string | null;
  onUnsent: (id: string, what: "retry" | "drop" | "group") => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const colors = useColors();
  const { width } = useWindowDimensions();
  const thread = held?.thread ?? null;
  useBotStates();
  const bots = parties.filter((each) => each.kind === "bot").map((party) => ({ party, now: botStateOf(party, clock()) ?? {} }));
  const who = namesOf(parties, held?.thread?.title ?? null);
  const box = held?.thread?.title == null ? who : boxName(who, look.compact);
  const closed = thread?.state === "closed";
  /** On a computer a topic in focus heads its page with one line: who it is with, then its subject. */
  const inShell = usePhoneShell() !== null && alone;
  const mayClose = thread !== null && !closed && thread.may_close === true;
  const line = alone && !look.compact && width >= ONE_LINE_FROM;
  const trouble = troubleWords(parties);
  const placeholder = closed ? "Reply to reopen" : thread?.waiting_on === me ? `Answer ${box}` : `Reply to ${box}`;
  /** Counts the quotes added from here, so the box takes the cursor for what comes next. */
  const [added, setAdded] = useState(0);
  const latest = useRef(draft);
  latest.current = draft;
  const quote = (words: string, note: string) => {
    onDraft({ ...latest.current, quotes: [...(latest.current.quotes ?? []), { id: `quote-${Date.now()}`, words, note }] });
    setAdded(added + 1);
  };
  return (
    <View {...DROP_AREA} style={styles.pane} accessibilityLabel={thread?.topic} testID="agent-mail-thread">
      <View style={styles.pane}>
      {/*
        The messages stay mounted, at their place, under a page opened from them: Back finds the same spot. Hidden from
        the keyboard and a screen reader while they are under it.
      */}
      <View style={[styles.pane, page !== null && styles.under]} aria-hidden={page !== null} testID="agent-mail-thread-log">
        {inShell ? (
          <PhoneChatHead back={<BackKey to="all topics" onPress={onBack} testID="agent-mail-to-topics" />} name={who} line={thread?.topic ?? ""} trouble={trouble ?? ""} onInfo={onNames} onDone={mayClose ? onClose : undefined} more={mayClose ? menu : null} muted={thread?.muted === true || chatMuted} status={status} />
        ) : (
        <View style={[styles.head, alone && styles.headTouch]}>
          {alone ? <BackKey to="all topics" onPress={onBack} testID="agent-mail-to-topics" /> : null}
          <View style={[styles.titles, line && styles.titlesLine]}>
            {names || alone ? (
              <PressRow accessibilityLabel={[who, trouble, "details"].filter(Boolean).join(", ")} onPress={onNames} hitSlop={8} style={[styles.whoLine, line && styles.whoFace]} testID="agent-mail-thread-who">
                {line ? <ChatFace parties={parties} size={look.face} ground={colors.noteSheet} plain /> : null}
                <Text numberOfLines={1} style={[styles.names, line && { fontSize: look.row, lineHeight: 24 }]}>{who}</Text>
                <BotLine parties={parties} size={pointerType.meta} dotted="always" />
              </PressRow>
            ) : null}
            {line ? <View style={styles.rule} /> : null}
            <Text role="heading" aria-level={2} numberOfLines={line ? 1 : undefined} style={[styles.title, alone && styles.titleTouch, line && styles.titleLine, { fontSize: look.title }]}>{thread?.topic ?? ""}</Text>
          </View>
          {look.compact ? status : null}
          {thread?.muted === true ? <MutedMark size={look.icon} color={colors.muted} style={styles.done} /> : null}
          {!mayClose ? null : <Button kind="quiet" size={look.compact ? "lg" : "sm"} label="Mark done" onPress={onClose} icon={({ color }) => <Icon name="check" size={look.icon} color={color} />} style={styles.done} testID="agent-mail-close" />}
          {mayClose && !look.compact ? menu : null}
          {alone ? null : <View style={styles.hide}><CloseKey label="Hide this panel" onPress={onHide} testID="agent-mail-hide" /></View>}
        </View>
        )}
        <NoteContext.Provider value={thread?.note ?? null}>
          <ThreadPictures rows={held?.rows ?? held?.unsent}>
            <QuoteLayer onAdd={onSend === null || page !== null ? null : quote}>
              <ThreadLog held={held} back={back} me={me} people={people} two={shownSides(parties).length > 1} reach={shownSides(parties).length > 2 ? "everyone" : "both"} bots={bots} clock={clock} now={now} wide={alone} offline={offline} onUnsent={onUnsent} onOlder={onOlder} onEnd={onEnd} onRetry={onRetry} onOpenPage={onPage} />
            </QuoteLayer>
          </ThreadPictures>
        </NoteContext.Provider>
      </View>
      {page === null ? null : (
        <View style={styles.over}>
          <PagePane page={page} Page={Page} onBack={() => onPage(null)} onOpen={onPage} onFull={() => onFull(page)} onClose={alone ? null : onHide} />
        </View>
      )}
      </View>
      {foot}
      {onSend === null ? null : (
        <WriteBox start={!alone}>
          <Composer subject={false} attach taken={added} draft={draft} onDraft={onDraft} placeholder={placeholder} label={placeholder} note={note} onSend={onSend} />
        </WriteBox>
      )}
    </View>
  );
}

/** Where a composer sits: the width of the words above it. */
export function WriteBox({ start = false, children }: { start?: boolean; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return <View style={[styles.write, start && styles.writeStart, look.compact && styles.writeTouch]}>{children}</View>;
}
WriteBox.Composer = Composer;

/** Narrower than this a computer's window stacks the name over the subject, as a phone does. */
const ONE_LINE_FROM = 620;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { flex: 1, minHeight: 0 },
    // Still laid out, so it keeps its scroll; on the web it also leaves the tab order.
    under: { opacity: 0, pointerEvents: "none", visibility: "hidden" } as never,
    over: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    head: { flexDirection: "row", alignItems: "flex-start", gap: space.x2, flexShrink: 0, minHeight: 44, paddingVertical: 6, paddingLeft: space.x6, paddingRight: space.x2 },
    headTouch: { alignItems: "center", minHeight: 48, paddingVertical: space.x1, paddingLeft: space.x1, paddingRight: space.x4 },
    // Level with the first line of a title that takes two.
    hide: { alignSelf: "flex-start" },
    done: { alignSelf: "center" },
    titles: { flex: 1, minWidth: 0 },
    titlesLine: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    whoFace: { alignItems: "center", gap: space.x2, flexShrink: 0, maxWidth: "40%" },
    rule: { width: StyleSheet.hairlineWidth, height: 16, backgroundColor: colors.lineStrong },
    titleLine: { flex: 1, minWidth: 0 },
    whoLine: { flexDirection: "row", alignItems: "baseline", gap: 6 },
    title: { color: colors.text, fontWeight: "600", lineHeight: 24, paddingVertical: space.x1 },
    titleTouch: { paddingVertical: 0 },
    names: { color: colors.muted, fontSize: pointerType.meta, lineHeight: 16, borderRadius: radii.sm },
    write: { width: "100%", maxWidth: 688, alignSelf: "center", flexShrink: 0, paddingHorizontal: space.x6, paddingBottom: space.x3 },
    writeStart: { alignSelf: "flex-start" },
    writeTouch: { paddingHorizontal: space.x3, paddingBottom: space.x3 },
  });
