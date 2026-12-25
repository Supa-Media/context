/**
 * A person's chat with one Context-managed bot (SUPA-267, Urkel's chat-ui-spec.md). It reuses the Tex chat's own
 * parts, so the two chats look and behave alike: `TexChatRow` for bubbles, `TexChatComposer` for the box, the Tex
 * day labels, group times and 48 px stick-to-foot. What differs is said here:
 *
 * - The header names the bot, with one status line (the same word the list and its panel use), and opens its panel
 *   (Activity, Mail, Setup) when pressed. In the side panel its Back goes to that panel too, and it draws no ground of
 *   its own, as the Tex chat there.
 * - Incoming bubbles carry the bot's avatar on the first of a group; anyone else in the note is a centred line.
 * - The hover bar has Reply and Copy only: mail is append-only, so no edit or unsend, and no tapbacks.
 * - No urgent toggle: the gateway makes every person's line urgent (brief rule 2).
 * - The paperclip adds pictures only (Dev, 2026-12-20), each kept in the workspace and embedded in the mail line, so the
 *   bot reads it with `read_image` through the same note.
 * - One delivery line, under the person's newest message only (section 4).
 *
 * It draws a `BotChatViewModel` and decides nothing, so the fixture (`BotChatFixture.tsx`) draws every state with no
 * network, and `useBotChat.ts` feeds it in the product.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { BackButton } from "../design/components/BackButton";
import { Button } from "../design/components/Button";
import { StatusWords, type StatusTone } from "../design/components/StatusWords";
import { Text } from "../design/components/Text";
import { motion, radii, space, texChatType } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { useReducedMotion } from "../design/useReducedMotion";
import { dayLabels } from "../tex/chat/appChatDays";
import type { AppChatRow } from "../tex/chat/appChatGateway";
import { TexChatComposer, type ReplyTarget } from "../tex/chat/TexChatComposer";
import { TexChatRow } from "../tex/chat/TexChatRow";
import type { HelperStep } from "../console/files/folderPage/areas/botHelpers";
import { HelperProgress } from "./HelperProgress";
import { deliveryOf, deliveryWords, emptyWords, headerWords, lastMine, slowWake, type BotChatEntry, type BotReach } from "./botChatModel";

/** Rows from the same side within this long share one time under them (as the Tex chat). */
const GROUP_MS = 5 * 60_000;
/** How close to the foot of the log the reader must be for new rows to pull it down (as the Tex chat). */
const STICK_PX = 48;

/** What the chat draws. */
export interface BotChatViewModel {
  /** The bot's shown name, "Helper Bot". */
  readonly name: string;
  readonly reach: BotReach;
  /** A check-in bot's cadence in minutes, for "about 15 min". */
  readonly checksEvery?: number | null;
  /** `idle` until the note is first read. */
  readonly phase: "idle" | "listed";
  readonly entries: readonly BotChatEntry[];
  /** The person's line being saved now, shown at once; null when none. */
  readonly pending: { readonly text: string; readonly at: number; readonly failed: boolean; readonly previews?: readonly string[] } | null;
  /** The reader can add pictures to a line: the composer shows its attach key. */
  readonly canAttach?: boolean;
  /** A URL to draw a picture a line embeds (or a preview being sent), null while it loads. */
  pictureUrl?(id: string): string | null;
  /** The runner said a run started or queued at or after the person's newest line. */
  readonly woke: boolean;
  /** A short sentence above the composer, or null. */
  readonly error: string | null;
  send(text: string, replyTo: ReplyTarget | null, pictures?: readonly Blob[]): void;
  retry(): void;
  /**
   * A helper's thread, not the bot's chat (Dev, 2026-12-21): the header names its task and status, its Progress list
   * shows under it, a sent line is read at the helper's next check, and an ended helper's box is one quiet line.
   */
  readonly helper?: {
    readonly title: string;
    readonly status: string;
    readonly steps: readonly HelperStep[];
    /** "Done at 11:20 am.", in place of the box once it has ended; null while it works. */
    readonly ended: string | null;
    /** When the newest message its live hook handed it was written (SUPA-273): a line at or before it reads Seen. */
    readonly seenAt?: number | null;
    /** A managed helper with no live delivery (Codex, Antigravity): a line is read after it finishes. */
    readonly afterFinish?: boolean;
  };
}

/** Under a person's newest line in a helper's thread: Seen once its hook handed it over, else when it will be read. */
export function helperDelivery(helper: { seenAt?: number | null; afterFinish?: boolean }, at: number): string {
  if (helper.seenAt != null && at <= helper.seenAt + 999) return "Seen";
  return helper.afterFinish === true ? "Read after it finishes" : "Read at its next check";
}

export function BotChatView({
  view,
  face,
  onBack,
  onOpenPanel,
  onOpenThread,
  onSetUp,
  status: botStatus = null,
  inPanel = false,
  now: nowProp,
}: {
  view: BotChatViewModel;
  /** The bot's avatar, drawn at the size asked. */
  face: (size: number) => ReactNode;
  /** The back chevron: to the chat list on a phone, to the bot's profile in the side panel. */
  onBack?: () => void;
  /** How the bot is doing, in the list's own word (`botStatusNow`); null while unknown, when the header says what `reach` does. */
  status?: { readonly word: string; readonly tone: StatusTone; /** A message has to wait, so an empty chat promises none right away. */ readonly waits?: boolean } | null;
  /** In the console's side panel. */
  inPanel?: boolean;
  /** Opens the bot's panel from its name. */
  onOpenPanel: () => void;
  /** Opens the note in Agent Mail, from a centred line. */
  onOpenThread?: () => void;
  /** "Set it up", for a bot that can't get messages yet. */
  onSetUp?: () => void;
  /** Fixed in a fixture so the screenshots hold still. */
  now?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [reply, setReply] = useState<ReplyTarget | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const now = nowProp ?? tick;
  const log = useRef<ScrollView>(null);
  const stuck = useRef(true);

  const reach = view.reach;
  const name = view.name;
  const pendingRow: AppChatRow | null =
    view.pending === null
      ? null
      : view.pending.previews !== undefined && view.pending.previews.length > 0
        ? { id: "pending", who: "me", kind: "picture", text: view.pending.text, at: view.pending.at, pics: [...view.pending.previews] }
        : { id: "pending", who: "me", kind: "text", text: view.pending.text, at: view.pending.at };
  const entries: BotChatEntry[] = pendingRow === null ? [...view.entries] : [...view.entries, { kind: "row", row: pendingRow, from: "me" }];
  const days = dayLabels(
    entries.map((entry) => ({ entry, at: entry.kind === "row" ? entry.row.at : entry.at })),
    new Date(now),
  );
  const dayOf = new Map([...days].map(([key, label]) => [key.entry, label] as const));

  const mine = pendingRow ?? lastMine(view.entries);
  const delivery = deliveryOf({ entries: view.entries, reach, sending: view.pending !== null && !view.pending.failed, failed: view.pending?.failed === true, woke: view.woke });
  const slow = slowWake(delivery, mine?.at ?? null, now);

  // "Still waiting" turns on by itself once the 60 s target passes.
  useEffect(() => {
    if (nowProp !== undefined || delivery !== "sent") return;
    const timer = setInterval(() => setTick(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [delivery, nowProp]);

  const send = (text: string, pictures: readonly Blob[] = []) => {
    stuck.current = true;
    view.send(text, reply, pictures);
    setReply(null);
  };
  // A picture opened full size, over the chat; Escape or a press closes it.
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    if (opened === null || typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpened(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [opened]);

  const disabled = reach === "unreachable";
  const helper = view.helper;
  const title = helper?.title ?? name;
  const shown = helper === undefined ? botStatus : null;
  const status = helper?.status ?? shown?.word ?? headerWords(reach, name);

  return (
    <View style={[styles.root, inPanel ? null : styles.ground]} testID="bot-chat">
      <View style={[styles.header, inPanel ? styles.headerInPanel : styles.ground]}>
        {onBack === undefined ? null : (
          <BackButton to={inPanel ? `${name}'s profile` : "chats"} onPress={onBack} bare touch={!inPanel} testID="bot-chat-back" />
        )}
        <Pressable
          onPress={onOpenPanel}
          accessibilityRole="button"
          accessibilityLabel={`${title}, ${status}. Open ${helper === undefined ? "its" : `${name}'s`} panel`}
          style={styles.who}
          testID="bot-chat-header"
        >
          <View aria-hidden>{face(32)}</View>
          <View style={styles.whoText}>
            <Text variant="tree" numberOfLines={1} style={styles.name}>
              {title}
            </Text>
            <View aria-live="polite" testID="bot-chat-status">
              {shown === null ? (
                <Text variant="meta" numberOfLines={1} style={styles.muted}>
                  {status}
                </Text>
              ) : (
                <StatusWords tone={shown.tone} variant="meta" numberOfLines={1}>
                  {shown.word}
                </StatusWords>
              )}
            </View>
          </View>
        </Pressable>
      </View>
      {helper === undefined ? null : <HelperProgress steps={helper.steps} />}

      <ScrollView
        ref={log}
        style={styles.log}
        contentContainerStyle={styles.logBody}
        onScroll={(event) => {
          const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
          stuck.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < STICK_PX;
        }}
        scrollEventThrottle={64}
        onContentSizeChange={() => {
          if (stuck.current) log.current?.scrollToEnd({ animated: false });
        }}
        testID="bot-chat-log"
      >
        {entries.length === 0 || disabled ? (
          <View style={styles.empty}>
            <Text variant="foot" style={styles.muted} testID="bot-chat-empty">
              {view.phase === "idle" && !disabled ? "" : helper !== undefined ? `Message ${name}'s helper. It reads your message at its next check.` : emptyWords(reach, name, shown?.tone === "blocked" || shown?.waits === true)}
            </Text>
            {disabled && onSetUp !== undefined ? <Button kind="quiet" label="Set it up" onPress={onSetUp} testID="bot-chat-setup" /> : null}
          </View>
        ) : null}

        {disabled
          ? null
          : entries.map((entry, index) => {
              const day = dayOf.get(entry);
              const dayLine =
                day === undefined ? null : (
                  <Text style={[styles.muted, styles.day]} testID={`bot-chat-day-${index}`}>
                    {day}
                  </Text>
                );
              if (entry.kind === "system") {
                return (
                  <View key={entry.id}>
                    {dayLine}
                    <Pressable onPress={onOpenThread} disabled={onOpenThread === undefined} accessibilityRole="link" style={styles.system} testID="bot-chat-system">
                      <Text variant="meta" style={styles.muted}>
                        {`${entry.text} · ${timeText(entry.at)}`}
                      </Text>
                    </Pressable>
                  </View>
                );
              }
              const row = entry.row;
              const prev = entries[index - 1];
              const next = entries[index + 1];
              const sameSide = (other: BotChatEntry | undefined) => other !== undefined && other.kind === "row" && other.row.who === row.who && Math.abs(other.row.at - row.at) <= GROUP_MS;
              const firstOfGroup = !sameSide(prev);
              const isNewest = row === mine;
              const timeLabel = isNewest && row.who === "me" ? null : sameSide(next) ? null : timeText(row.at);
              const incoming = row.who === "tex";
              const bubble = (
                <TexChatRow
                  line={row}
                  askOpen={false}
                  answer={undefined}
                  pictureUrl={(id) => view.pictureUrl?.(id) ?? null}
                  timeLabel={timeLabel}
                  reacts={false}
                  onOpenPicture={setOpened}
                  onAnswer={() => {}}
                  onDecide={() => {}}
                  onReact={() => {}}
                  onReply={(target) => setReply({ id: target.id, who: target.who, text: target.text })}
                  onEdit={() => {}}
                  onUnsend={() => {}}
                  onRetry={() => view.retry()}
                  onJump={() => {}}
                  below={
                    isNewest && row.who === "me" && delivery !== null && delivery !== "replied" ? (
                      <DeliveryLine
                        text={
                          helper !== undefined && (delivery === "sent" || delivery === "woken")
                            ? `${timeText(row.at)} · ${helperDelivery(helper, row.at)}`
                            : deliveryWords(delivery, { at: timeText(row.at), bot: name, checksEvery: view.checksEvery ?? null, slow })
                        }
                        tone={delivery === "failed" ? "crit" : slow && helper === undefined ? "warn" : "dim"}
                        onRetry={delivery === "failed" ? view.retry : undefined}
                      />
                    ) : undefined
                  }
                />
              );
              return (
                <View key={row.id} accessibilityLabel={`${row.who === "me" ? "You" : name}, ${timeText(row.at)}: ${row.text || "Picture"}`}>
                  {dayLine}
                  {incoming ? (
                    <View style={styles.incoming}>
                      <View style={styles.avatarSlot} aria-hidden testID={firstOfGroup ? "bot-chat-avatar" : undefined}>
                        {firstOfGroup ? face(24) : null}
                      </View>
                      <View style={styles.incomingBubble}>{bubble}</View>
                    </View>
                  ) : (
                    bubble
                  )}
                </View>
              );
            })}

        {reach === "working" && !disabled ? <Working name={name} styles={styles} colors={colors} /> : null}
      </ScrollView>

      {/* A failed send says so once, in the line under its bubble (chat-ui-spec section 4). */}
      {view.error !== null && view.pending?.failed !== true ? (
        <Text variant="foot" style={styles.error} testID="bot-chat-error">
          {view.error}
        </Text>
      ) : null}

      {helper?.ended != null ? (
        <Text variant="foot" style={[styles.muted, styles.ended]} testID="bot-chat-ended">
          {helper.ended}
        </Text>
      ) : (
      <TexChatComposer
        sending={view.pending !== null && !view.pending.failed}
        disabled={disabled}
        reply={reply}
        edit={null}
        onCancelReply={() => setReply(null)}
        onCancelEdit={() => {}}
        onSend={(text, pictures) => send(text, pictures)}
        placeholder={`Message ${name}`}
        attach={view.canAttach === true}
        picturesOnly
      />
      )}

      {opened !== null ? (
        <Pressable onPress={() => setOpened(null)} accessibilityRole="button" accessibilityLabel="Close picture" style={styles.overlay} testID="bot-chat-picture">
          <Image source={{ uri: opened }} style={styles.full} resizeMode="contain" accessibilityLabel="Picture, full size" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** The one line under the newest sent bubble, a polite live region (section 6). */
function DeliveryLine({ text, tone, onRetry }: { text: string; tone: "dim" | "warn" | "crit"; onRetry?: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const words = (
    <Text variant="meta" style={tone === "crit" ? styles.deliveryCrit : tone === "warn" ? styles.deliveryWarn : styles.delivery}>
      {text}
    </Text>
  );
  return (
    <View style={styles.deliveryRow} aria-live="polite" testID="bot-chat-delivery">
      {onRetry === undefined ? (
        words
      ) : (
        <Pressable onPress={onRetry} accessibilityRole="button" accessibilityLabel="Try again" testID="bot-chat-retry">
          {words}
        </Pressable>
      )}
    </View>
  );
}

/** "{Bot} is working…" with three dots, in the log's foot, while its run is live. Never the Tex mascot. */
function Working({ name, styles, colors }: { name: string; styles: Styles; colors: Colors }) {
  const reduce = useReducedMotion();
  const a = useRef(new Animated.Value(0.3)).current;
  const b = useRef(new Animated.Value(0.3)).current;
  const c = useRef(new Animated.Value(0.3)).current;
  const dots = [a, b, c];
  useEffect(() => {
    if (reduce) return;
    const loops = dots.map((value, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(index * 150),
          Animated.timing(value, { toValue: 1, duration: motion.liveMs, useNativeDriver: false }),
          Animated.timing(value, { toValue: 0.3, duration: motion.liveMs, useNativeDriver: false }),
        ]),
      ),
    );
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
    // The three values are made once and never change identity.
  }, [reduce]);
  return (
    <View style={styles.working} testID="bot-chat-working">
      <View style={styles.dots} accessibilityLabel={`${name} is working`}>
        {dots.map((value, index) => (
          <Animated.View key={index} style={[styles.dot, { backgroundColor: colors.muted, opacity: reduce ? 0.6 : value }]} />
        ))}
      </View>
      <Text variant="foot" style={styles.muted}>{`${name} is working…`}</Text>
    </View>
  );
}

function timeText(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

type Styles = ReturnType<typeof makeStyles>;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0, position: "relative" },
    ground: { backgroundColor: colors.noteSheet },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingHorizontal: space.x3,
      paddingVertical: space.x2,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    headerInPanel: { paddingLeft: space.x1 },
    who: { flexDirection: "row", alignItems: "center", gap: space.x2, flexShrink: 1, minHeight: 44 },
    whoText: { flexShrink: 1, minWidth: 0 },
    name: { fontWeight: "600" },
    muted: { color: colors.muted },
    day: { alignSelf: "center", fontSize: texChatType.status, marginTop: 10, marginBottom: 4 },
    log: { flex: 1, minHeight: 0 },
    logBody: { flexGrow: 1, paddingTop: 12, paddingHorizontal: 14, paddingBottom: 8, gap: 6, justifyContent: "flex-end" },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 120, gap: space.x3, paddingHorizontal: space.x4 },
    system: { alignSelf: "center", paddingVertical: space.x1, paddingHorizontal: space.x2 },
    incoming: { flexDirection: "row", alignItems: "flex-end", gap: space.x2 },
    avatarSlot: { width: 24, paddingBottom: 18 },
    incomingBubble: { flex: 1, minWidth: 0 },
    deliveryRow: { alignSelf: "flex-end", marginTop: 3 },
    delivery: { color: colors.appDim, fontSize: texChatType.status },
    deliveryWarn: { color: colors.warnText, fontSize: texChatType.status },
    deliveryCrit: { color: colors.critText, fontSize: texChatType.status },
    working: { alignSelf: "flex-start", gap: space.x1, paddingLeft: 24 + space.x2 },
    dots: {
      flexDirection: "row",
      alignSelf: "flex-start",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: space.x3,
      paddingVertical: space.x2,
      borderRadius: radii.tile,
      borderBottomLeftRadius: radii.xs,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surface2,
    },
    dot: { width: 6, height: 6, borderRadius: radii.pill },
    error: { color: colors.critText, paddingHorizontal: space.x4 },
    ended: { textAlign: "center", paddingHorizontal: space.x4, paddingVertical: space.x4 },
    // A picture full size over the chat, as the Tex chat opens one.
    overlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 10, alignItems: "center", justifyContent: "center", padding: space.x4, backgroundColor: colors.scrim },
    full: { width: "100%", height: "100%" },
  });
