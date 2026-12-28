import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { space, texChatType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import {
  cardReplyWords,
  isPending,
  openAskRow,
  type AppChatRow,
  type AskChoice,
  type ChatLine,
  type ReactionEmoji,
} from "./appChatGateway";
import { useRevealedText } from "./appChatReveal";
import { dayLabels } from "./appChatDays";
import { TexDeliveryLine } from "./TexDeliveryLine";
import { TexWorkingLine } from "./TexWorkingLine";
import type { ApprovalsView } from "../../approvals/useApprovals";
import { useAppChat, type AppChatView } from "./useAppChat";
import { TexChatComposer, type EditTarget, type ReplyTarget } from "./TexChatComposer";
import { TexChatRow, type TexChatRowProps } from "./TexChatRow";
import type { PickedFile } from "./appChatFiles";
import { chatTimeline } from "./approvalTimeline";
import { TexApprovalCard } from "./TexApprovalCard";
import type { SeenBody } from "./appChatSeen";
import { useChatOnPage } from "./chatPage";
import { useTexHome, type KeeperProps, type TexBox } from "./texHome";
import { TexSays } from "./TexSays";

/** How long a row stays lit after the log jumps to it. */
const FLASH_MS = 1500;
/** The line in the middle of an empty chat. */
export const TEX_EMPTY = "Say hi to Tex, or send it something to do.";
/** The line when this console cannot reach Tex at all. */
export const TEX_UNAVAILABLE = "Tex is not reachable from this console.";

/** Rows from the same person within this long share one time under them. */
const GROUP_MS = 5 * 60_000;
/** How close to the foot of the log the reader must be for new rows to pull it down. */
const STICK_PX = 48;

/**
 * The console's right-panel tab for the chat with Tex: the person's own chat
 * with Tex, the same history as their texts.
 *
 * Kept mounted behind the other tabs once the console has loaded (`AsidePanel`),
 * so opening it shows the chat at once; `active` says whether it is on screen.
 * What it draws is decided by `AppChatView`, the hook's
 * return value, which the other half of the tab (`TexChatView`) takes as a
 * prop so it can be drawn with a fake.
 */
export function TexChatTab({
  workspaceId,
  endpoint,
  approvals,
  onOpenNote,
  seen,
  active = true,
  ...place
}: {
  workspaceId: string;
  endpoint: string;
  /** The held calls waiting on the person, drawn as cards in the log. */
  approvals?: ApprovalsView;
  /** Opens a note a row links to, by its href and path; `null` where the console cannot open one. */
  onOpenNote?: ((href: string, path: string) => void) | null;
  /** What the person has open, read at each new send and sent with it. */
  seen?: () => SeenBody | null;
  /** Whether the tab is on screen; it is kept mounted, hidden, while another tab shows. */
  active?: boolean;
} & ChatPlace) {
  // On a phone the shell keeps the chat, and this page draws it. One about a note is that note's own.
  const kept = useTexHome();
  const home = place.aboveBox === undefined ? kept : null;
  const own = useAppChat({ workspaceId, endpoint, enabled: home === null });
  const keep = home?.keep;
  useEffect(() => keep?.({ workspaceId, endpoint, Keeper: KeepsChat }), [keep, workspaceId, endpoint]);
  const view = home === null ? own : (home.viewOf(workspaceId) ?? own);
  /*
    Opening the tab asks for the approvals again, as pressing the old Approvals
    tab did: the count on the tab is up to a minute old, and the cards a person
    opened the chat to answer should be the ones waiting now.
  */
  const refreshApprovals = useRef(approvals?.refresh);
  refreshApprovals.current = approvals?.refresh;
  useEffect(() => {
    if (active) refreshApprovals.current?.();
  }, [active]);
  return <TexChatView view={view} approvals={approvals} onOpenNote={onOpenNote} seen={seen} active={active} {...place} {...(home === null ? {} : { box: home.boxOf(workspaceId) })} />;
}

/** Runs the chat for the shell (`texHome.tsx`), whether or not its page is on screen. */
function KeepsChat({ workspaceId, endpoint, onView }: KeeperProps) {
  const view = useAppChat({ workspaceId, endpoint, enabled: true });
  const told = useRef(onView);
  told.current = onView;
  useLayoutEffect(() => told.current(view), [view]);
  return null;
}

/** What a chat drawn somewhere of its own says there: beside a note on a phone, it is about that note. */
export interface ChatPlace {
  /** Drawn over the box, and given the box's own send. */
  aboveBox?: (send: (text: string) => void, nothingSaid: boolean) => ReactNode;
  /** The box's empty words. */
  placeholder?: string;
  /** What stands in the middle while nothing has been said, in place of "Say hi to Tex". */
  empty?: ReactNode;
}

/** The tab's face: a header with Tex, the log, the line while Tex works, the approval, the box. */
export function TexChatView({
  view,
  approvals,
  onOpenNote,
  seen,
  active = true,
  aboveBox,
  placeholder,
  empty,
  box,
}: {
  view: AppChatView;
  approvals?: ApprovalsView;
  onOpenNote?: ((href: string, path: string) => void) | null;
  /** What the person has open, read when a new text is sent (edits carry none). */
  seen?: () => SeenBody | null;
  /** False while hidden behind another tab: its keys (Esc) are left to whatever is on screen. */
  active?: boolean;
  /** What is in its box, kept while the chat is off the screen. */
  box?: TexBox;
} & ChatPlace) {
  const styles = useThemedStyles(makeStyles);
  const page = useChatOnPage();
  const [reply, setReply] = useState<ReplyTarget | null>(box?.reply ?? null);
  const [edit, setEdit] = useState<EditTarget | null>(box?.edit ?? null);
  useEffect(() => {
    if (box !== undefined) Object.assign(box, { reply, edit });
  }, [box, reply, edit]);
  const [opened, setOpened] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const log = useRef<ScrollView>(null);
  const stuck = useRef(true);
  /*
    Whether the log has been put at its end since it was last shown. Until it
    has, it jumps there; after, new lines glide in. The chat is mounted hidden
    behind the panel (`AsidePanel`), so showing it, or its history arriving,
    must not animate a scroll from the first line down (Dev2, 2026-11-21:
    "it just rushes and scrolls all the way down").
  */
  const placed = useRef(false);
  const rows = useRef(0);
  const toEnd = () => {
    log.current?.scrollToEnd({ animated: placed.current });
    // An empty log has no end to be at yet: the history arriving still jumps rather than glides.
    if (rows.current > 0) placed.current = true;
  };
  const ys = useRef(new Map<string, number>());
  // The rows the first load showed. A Tex text that arrives after it types in; these never do.
  const firstLoad = useRef<Set<string> | null>(null);

  const { lines } = view;
  const timeline = chatTimeline(lines, approvals);
  rows.current = timeline.length;
  if (firstLoad.current === null && view.phase === "listed") {
    firstLoad.current = new Set(lines.flatMap((line) => (isPending(line) ? [] : [line.id])));
  }
  // "Yesterday" / "Today" above the first line of each day.
  const days = dayLabels(lines, new Date());
  // The approval Tex is waiting on, if any: its buttons show under that row only.
  const askId = openAskRow(lines)?.id ?? null;
  // Rows from one person share a time under the last of them, read off the lines alone.
  const timeLabels = new Map<ChatLine, string | null>();
  lines.forEach((line, index) => {
    const next = lines[index + 1];
    timeLabels.set(
      line,
      next === undefined || next.who !== line.who || next.at - line.at > GROUP_MS ? timeText(line.at) : null,
    );
  });

  // Esc closes the picture overlay.
  useEffect(() => {
    if (!active || opened === null || typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpened(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, opened]);

  // Esc stops the turn while Tex is busy (web only). It yields to the picture overlay, which takes Esc first.
  useEffect(() => {
    if (!active || !view.busy || opened !== null || typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) view.stop();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, view.busy, view.stop, opened]);

  // The row a jump landed on is lit for a moment, then goes back to plain.
  useEffect(() => {
    if (flashId === null) return;
    const timer = setTimeout(() => setFlashId(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flashId]);

  const jump = (rowId: string) => {
    const y = ys.current.get(rowId);
    if (y === undefined) return;
    stuck.current = false;
    log.current?.scrollTo({ y: Math.max(0, y - space.x2), animated: true });
    setFlashId(rowId);
  };

  const send = (text: string, pictures: Blob[], files: PickedFile[]) => {
    stuck.current = true;
    if (edit !== null) {
      view.edit(edit.id, text);
      setEdit(null);
      return;
    }
    // Files ride along only when there are some, so a words-and-pictures send looks as it always did.
    view.send(text, { pictures, ...(files.length > 0 ? { files } : {}), replyTo: reply?.id ?? null, seen: seen?.() ?? null });
    setReply(null);
  };

  const react = (rowId: string, emoji: ReactionEmoji) => view.react(rowId, emoji);

  return (
    <View style={styles.root} testID="tex-chat">
      <ScrollView
        ref={log}
        style={styles.log}
        contentContainerStyle={[styles.logBody, page && styles.logPage]}
        onScroll={(event) => {
          const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
          stuck.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < STICK_PX;
        }}
        scrollEventThrottle={64}
        onLayout={(event) => {
          // Hidden, the log has no height; shown again, it opens at its end without a glide.
          if (event.nativeEvent.layout.height === 0) {
            placed.current = false;
            return;
          }
          if (!placed.current) stuck.current = true;
          // Made shorter, by the keyboard or a growing box, it keeps its end in view too.
          if (stuck.current) toEnd();
        }}
        onContentSizeChange={(_width, height) => {
          if (height === 0) return;
          if (stuck.current) toEnd();
        }}
        testID="tex-log"
      >
        {timeline.length === 0 ? (
          <View style={styles.empty}>
            {view.available && view.phase !== "idle" && empty !== undefined ? (
              empty
            ) : (
              <Text variant="foot" style={styles.muted} testID="tex-empty">
                {view.available ? (view.phase === "idle" ? "" : TEX_EMPTY) : TEX_UNAVAILABLE}
              </Text>
            )}
          </View>
        ) : null}

        {timeline.map((entry) => {
          if (entry.kind === "approval") {
            return (
              <TexApprovalCard
                key={`approval:${entry.approval.id}`}
                approval={entry.approval}
                state={entry.state}
                note={entry.note}
                now={Date.now()}
                onDecide={(id, action) => approvals?.decide(id, action)}
              />
            );
          }
          const line = entry.line;
          const key = isPending(line) ? line.localId : line.id;
          // A person's own text with a delivery state says its time in that line, so the group's time is not said twice.
          const ownState = !isPending(line) && line.who === "me" && line.state !== undefined;
          // On the phone's page a talk says no times.
          const timeLabel = ownState || page ? null : timeLabels.get(line) ?? null;
          const reveal = !isPending(line) && line.who === "tex" && isNewArrival(firstLoad.current, line.id);
          const day = days.get(line);
          const spoke = lines[lines.indexOf(line) - 1];
          return (
            <View
              key={key}
              onLayout={(event) => {
                if (!isPending(line)) ys.current.set(line.id, event.nativeEvent.layout.y);
              }}
            >
              {day !== undefined ? (
                <Text style={[styles.muted, styles.day]} testID={`tex-day-${key}`}>
                  {day}
                </Text>
              ) : null}
              {!page || spoke === undefined || spoke.who === line.who ? null : <View style={styles.turn} />}
              {page && line.who === "tex" && spoke?.who !== "tex" ? <TexSays /> : null}
              <RevealingRow
                line={line}
                reveal={reveal}
                askOpen={!isPending(line) && line.id === askId}
                answer={isPending(line) ? undefined : view.answers[line.id]}
                pictureUrl={view.pictureUrl}
                timeLabel={timeLabel}
                onOpenPicture={setOpened}
                onDownloadFile={view.downloadFile}
                onAnswer={(rowId: string, choice: AskChoice) => view.answer(rowId, choice)}
                onDecide={(rowId, choice, body) => view.decide(rowId, choice, body)}
                onReact={react}
                onReply={(row: AppChatRow) => {
                  setEdit(null);
                  setReply({ id: row.id, who: row.who, text: cardReplyWords(row.ask?.card, row.text) });
                }}
                onEdit={(row: AppChatRow) => {
                  setReply(null);
                  setEdit({ id: row.id, text: row.text });
                }}
                onUnsend={(rowId: string) => view.unsend(rowId)}
                onRetry={(localId: string) => view.retry(localId)}
                onJump={jump}
                onOpenNote={onOpenNote ?? null}
                flash={!isPending(line) && line.id === flashId}
                below={
                  !isPending(line) && line.who === "me" && line.state !== undefined ? (
                    <TexDeliveryLine
                      state={line.state}
                      at={timeText(line.at)}
                      failedAt={line.failedAt !== undefined ? timeText(line.failedAt) : undefined}
                      onRetry={() => view.retryRow(line.id)}
                      testID={`tex-delivery-${line.id}`}
                    />
                  ) : undefined
                }
              />
            </View>
          );
        })}

        {/*
          A refused or unanswered decision leaves its card waiting and says why here. A settled
          card already carries its own note, so that note is not said twice.
        */}
        {approvals?.notice?.tone === "warn" &&
        !approvals.decided.some((d) => d.note === approvals.notice?.text) ? (
          <Text variant="foot" style={styles.error} testID="tex-approvals-notice">
            {approvals.notice.text}
          </Text>
        ) : null}

        {approvals?.phase === "failed" && approvals.error !== null ? (
          <Text variant="foot" style={styles.muted} testID="tex-approvals-error">
            {approvals.error}
          </Text>
        ) : null}

        {/* One line for the whole turn, not only until Tex's first text. Gone while the chat can't be read: it would be a guess. */}
        {view.busy && !view.unread ? <TexWorkingLine since={turnSince(view)} testID="tex-working" /> : null}
      </ScrollView>

      {/* No pill over the log: the panel's own tab already says this is Tex, and the working line says when it works (Dev2 2026-11-21). */}
      {view.error !== null ? (
        <Text variant="foot" style={styles.error} testID="tex-error">
          {view.error}
        </Text>
      ) : null}

      {typeof view.toast === "string" ? (
        <Text variant="meta" style={styles.toast} testID="tex-toast">
          {view.toast}
        </Text>
      ) : null}

      {view.available && !view.busy ? aboveBox?.((text) => send(text, [], []), timeline.length === 0) : null}

      <TexChatComposer
        {...(box === undefined ? {} : { box })}
        {...(placeholder === undefined ? {} : { placeholder })}
        sending={view.sending}
        disabled={!view.available}
        reply={reply}
        edit={edit}
        onCancelReply={() => setReply(null)}
        onCancelEdit={() => setEdit(null)}
        onSend={send}
        onTyping={view.typing}
        mode={view.busy ? "stop" : "send"}
        onStop={view.stop}
      />

      {opened !== null ? (
        <Pressable
          onPress={() => setOpened(null)}
          accessibilityRole="button"
          accessibilityLabel="Close picture"
          style={styles.overlay}
          testID="tex-overlay"
        >
          <Image source={{ uri: opened }} style={styles.full} resizeMode="contain" accessibilityLabel="Picture, full size" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Whether a Tex text is one that arrived after the first load, so it types in. */
function isNewArrival(firstLoad: Set<string> | null, id: string): boolean {
  return firstLoad !== null && !firstLoad.has(id);
}

/** A row that types its Tex words in when it is new; the row itself is drawn by `TexChatRow`. */
function RevealingRow({ reveal, ...props }: TexChatRowProps & { reveal: boolean }) {
  const shown = useRevealedText(props.line.text, reveal && !isPending(props.line));
  const line = reveal && !isPending(props.line) ? { ...props.line, text: shown } : props.line;
  return <TexChatRow {...props} line={line} />;
}

/** When the open turn began: the run's own start, else when the person opened it (a tap adds no text), else their last text. */
function turnSince(view: AppChatView): number {
  if (view.run !== null) return view.run.startedAt;
  if (view.openedAt !== null) return view.openedAt;
  const asked = [...view.lines].reverse().find((line) => isPending(line) || line.who === "me");
  return asked?.at ?? Date.now();
}

function timeText(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0, position: "relative" },
    muted: { color: colors.muted },
    day: { alignSelf: "center", fontSize: texChatType.status, marginTop: 10, marginBottom: 4 },
    log: { flex: 1, minHeight: 0 },
    logBody: {
      flexGrow: 1,
      paddingTop: 12,
      paddingHorizontal: 14,
      paddingBottom: 8,
      gap: 6,
      justifyContent: "flex-end",
    },
    /** On a phone's page a talk is read from the top. */
    logPage: { paddingHorizontal: space.x4, paddingBottom: space.x4, gap: space.x2, justifyContent: "flex-start" },
    /** Between what one said and what the other did. */
    turn: { height: space.x2 },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 120 },
    error: { color: colors.critText, paddingHorizontal: space.x4 },
    toast: { color: colors.muted, fontSize: texChatType.small, alignSelf: "center", paddingHorizontal: space.x4, paddingBottom: space.x1 },
    overlay: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 10,
      alignItems: "center",
      justifyContent: "center",
      padding: space.x4,
      backgroundColor: colors.scrim,
    },
    full: { width: "100%", height: "100%" },
  });
