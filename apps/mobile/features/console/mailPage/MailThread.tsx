/**
 * One conversation on Agent Mail: the mail between one group of mailboxes, read like a Slack channel, and a box that
 * adds to it. A conversation may gather several notes (`mailboxes.ts`): every line from each, oldest first. A message
 * with replies shows how many and when the last came, and its thread opens beside it (`ThreadPanel`; Dev2,
 * 2026-11-28: "The thread should live inside of the chat, sort of like a Slack thread").
 *
 * Writing here is mail, never a chat: the line is appended to a note's ```mail block, signed with the reader's
 * `@handle`, and whoever holds the area or the bot is told by the workspace, as for any new line. A new line goes to
 * the reader's own note in the conversation, else its newest; a reply goes to the note its thread is in.
 *
 * Read Slack style (Dev2, 2026-11-26): every message left-aligned under a header with the sender's face, name and
 * time, a run from one sender under one header, a line between days. The head names the people in the mail by face,
 * a bot by its own logo from its card, and links the note; it never shows the file's path.
 */

import { ConvexError } from "convex/values";
import { appendMail, openAsk, parseMail, type MailEvent } from "@context/shared/src/mail.cjs";
import { areaAboutPaths, isReadOnly, mayPost, postersFromAbouts, postersWords } from "@context/shared/src/memoMail.cjs";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { botsVersion, subscribeBots } from "../faces/botIdentity";
import { Pressable, ScrollView, StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { Text } from "../../design/components/Text";
import { Button } from "../../design/components/Button";
import { TextLink } from "../../design/components/TextLink";
import { radii, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { UnboundFace } from "../faces/AgentIdentityFace";
import { OwnerFace } from "../files/folderPage/Glyphs";
import type { FaceOf } from "./useBotFaces";
import { readByWords, receiptsFor, type MailRead, type Receipt } from "./receipts";
import { cardSlug } from "../files/folderPage/areas/seat";
import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { BOARD_AUDIENCE, clockLabel, isMe, messageLines, placeOf, sideName, waitedFor, waitingOnOf, type Conversation } from "./model";
import { agoLabel } from "../files/mail/model";
import { areasFolderNow } from "../files/jobIcons/jobFoldersNow";
import { MailComposer } from "./MailComposer";
import { MailMessage, RepliesLink } from "./MailMessage";
import { ThreadPanel } from "./ThreadPanel";
import { messageKey, stateWords, threadStates, threadsOf } from "./threads";
import { ThreadState } from "./ThreadState";
import { audienceOfRead, readersLine, type NoteAudience } from "./readers";
import { audienceContextOf } from "../privacy/audience";
import { positionPairOf, usePositionNamesVersion } from "./positionNames";
import { PositionAskActions, type AskChoice } from "./PositionAskActions";
import { emptyFilterWords, isMine, lineShown, type AskFilter } from "./askFilters";
import { AskFilterRow } from "./AskFilterRow";

export { appWords } from "./MailMessage";

/** How the page reads a note and writes it back: the app's own note reads and saves (`useMailIO`). */
export interface MailNoteIO {
  read(path: string): Promise<{
    text: string;
    etag: string;
    readOnly: boolean;
    encrypted?: boolean;
    /** Who reaches the note, at the reader's own scope (`effectiveVisibility`); absent from an older answer. */
    visibility?: string;
    exception?: boolean;
  }>;
  write(path: string, text: string, expectedEtag: string): Promise<unknown>;
  /** A picture named on a note (a bot's logo on its card), as a `src`; absent where pictures can't be read. */
  picture?(notePath: string, leaf: string): Promise<string | null>;
  /** The picture's cache key: the stored picture's name is a hash of its bytes. */
  pictureKey?(leaf: string): string;
  /** Keeps the reader's read of the note's mail and answers who has read it; absent, or null, where it can't. */
  reads?(path: string): Promise<readonly MailRead[] | null>;
  /** The lines holding `q` in mail the reader may see (`/files/mail` `{q}`); absent, or null, where it can't. */
  search?(q: string): Promise<readonly MailHit[] | null>;
}

/** A line a search found: its note, its time and sender, the message it answers, and its words. */
export interface MailHit {
  readonly path: string;
  readonly at: string;
  readonly from: string;
  /** Who the line was to, "everyone" for the whole conversation; null from a gateway that does not say. */
  readonly to: string | null;
  readonly replyTo: string | null;
  readonly text: string;
}

/** How near the end, in points, still counts as reading at the end: new lines then keep the view at the newest. */
export const END_SLACK = 80;

/** Whether a scrolled conversation is at (or within `END_SLACK` of) its newest line. */
export function readingAtEnd(at: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } }): boolean {
  return at.contentSize.height - (at.contentOffset.y + at.layoutMeasurement.height) < END_SLACK;
}

/** How often an open conversation asks again who has read it. */
export const READS_REFRESH_MS = 60_000;

/** `text` with `entry` appended to its mail block, or the reason it cannot be; `replyTo` threads it under that message. */
export function withMail(text: string, from: string, words: string, replyTo?: string): { text: string } | { error: string } {
  const result = appendMail(text, {
    from,
    kind: "mail",
    to: "everyone",
    text: words,
    ...(replyTo === undefined ? {} : { replyTo }),
  });
  if (result.error !== undefined) return { error: result.error };
  let out = text;
  for (const change of [...result.changes].sort((a, b) => b.from - a.from)) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return { text: out };
}

/** The height of the page's one header row: the list's head on the left, the thread's on the right (`MailPage`). */
export const MAIL_BAR = 92;

/** "You and Grok Bot", "@shyoh, Finance and You". */
function listedNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One note of the conversation as read: its lines and whether the reader may write there. */
type NoteRead =
  | { status: "failed" }
  | { status: "sealed" }
  | {
      status: "read";
      events: readonly MailEvent[];
      readOnly: boolean;
      /** Who can read it, from the same read (`readers.ts`); null when the read did not say. */
      audience: NoteAudience | null;
      /** A memo (`read_only: true`): who may post in it, from its area's `about.md`; null when it is no memo. */
      memo: { posters: readonly string[] | null } | null;
    };

/**
 * What a sender is told when a send's save failed after it started: the line may already be in the thread. A save can
 * land and lose its answer (the gateway's isolate killed mid-reply, 2026-12-05), and a mail line has no key yet that
 * makes a repeat harmless, so a resend can post the same message twice (`projects/mail-send-idempotency`).
 */
export const MAYBE_SENT = "That may or may not have sent. Check the thread before you send it again.";

/**
 * Writes one line to `target`, read just before and passed back at that version, and tried once. A failed save is
 * never tried again here, and the sender is told it may have landed (`MAYBE_SENT`). Stopgap until mail sends carry an
 * idempotency key; remove the once-only rule then (planned Tue 2026-12-08, `projects/mail-send-idempotency`).
 */
export async function sendMailLine(io: Pick<MailNoteIO, "read" | "write">, target: string, me: string, words: string, replyTo?: string): Promise<string | null> {
  const note = await io.read(target);
  const next = withMail(note.text, me, words, replyTo);
  if ("error" in next) return next.error;
  try {
    await io.write(target, next.text, note.etag);
    return null;
  } catch (error) {
    // A read-only memo's refusal names who can post: said as it is. Nothing was saved, so the sender may try elsewhere.
    return memoRefusalOf(error) ?? MAYBE_SENT;
  }
}

/** The words of a save refused because the mail is read-only (`MAIL_READ_ONLY`), or null for any other failure. */
export function memoRefusalOf(error: unknown): string | null {
  const data = error instanceof ConvexError ? (error.data as { code?: unknown; message?: unknown } | null) : null;
  if (data === null || typeof data !== "object" || data.code !== "MAIL_READ_ONLY") return null;
  return typeof data.message === "string" && data.message !== "" ? data.message : "This mail is read-only.";
}

/** Who may post in a memo at `path`: the nearest area `about.md` above it that names an owner, delegate or holder. */
async function memoPostersAt(io: MailNoteIO, path: string): Promise<readonly string[] | null> {
  const abouts = await Promise.all(areaAboutPaths(path).map((about) => io.read(about).then((note) => (note.encrypted === true ? null : note.text)).catch(() => null)));
  return postersFromAbouts(abouts);
}
type Read = { status: "reading" } | { status: "read"; notes: ReadonlyMap<string, NoteRead> };

/** The note a line or thread sits in, and its time: where search or a link asks the page to look. */
export interface MailFocus {
  readonly path: string;
  readonly at: string;
}

export function MailThread({
  conversation,
  io,
  me,
  onOpenNote,
  onSent,
  onBack,
  onClose,
  faceOf,
  focus = null,
  wide = true,
  onSender,
  combined,
  slug,
  seenAt,
  onPrivate,
}: {
  conversation: Conversation;
  io: MailNoteIO;
  /** The face for a name in this mail, and the app its line was signed with: the page's, shared with its list (`useBotFaces`). */
  faceOf: FaceOf;
  me?: string;
  onOpenNote: (path: string) => void;
  onSent: () => void;
  onBack?: () => void;
  /** On a wide page the thread's head is the page's header row on the right, and Close sits in it. */
  onClose?: () => void;
  /** A line to open at: a search hit, washed, with its thread open when it is a reply. */
  focus?: MailFocus | null;
  /** Whether a thread opens beside the conversation (a wide page) or in its place (a phone). */
  wide?: boolean;
  /** Shows all a sender's mail (a click on their name). */
  onSender?: (from: string) => void;
  /**
   * A bot's or area's combined history (`facets.ts`): read-only, every line marked with the conversation it is in, a
   * press on that opening it. No receipts are kept, and there is no box: mail is written in its own conversation.
   */
  combined?: { readonly chats: number; readonly sourceTitle: (path: string) => string; readonly onSource: (path: string) => void };
  /** The workspace's name, for "Everyone in @supa can read this mail" under the box. */
  slug?: string;
  /** The reader's last look at this mail before this opening, so Unread holds what was new as it opened. */
  seenAt?: string;
  /**
   * Opens the reader's own private mail with a seat's holder (`Private DM · individual only`, the SUPA-234 mock);
   * false when there is none to open yet.
   */
  onPrivate?: (holder: string) => boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const [read, setRead] = useState<Read>({ status: "reading" });
  const path = conversation.path;
  const paths = useMemo(() => conversation.paths ?? [conversation.path], [conversation.paths, conversation.path]);
  const pathsKey = paths.join("\n");
  const bot = conversation.place.kind === "bot" ? conversation.place.bot : null;

  const load = useCallback(async () => {
    const notes = new Map<string, NoteRead>();
    await Promise.all(
      paths.map(async (each) => {
        try {
          const note = await io.read(each);
          notes.set(
            each,
            note.encrypted === true
              ? { status: "sealed" }
              : {
                  status: "read",
                  events: parseMail(note.text).events,
                  readOnly: note.readOnly,
                  audience: audienceOfRead(note),
                  memo: isReadOnly(note.text) ? { posters: await memoPostersAt(io, each) } : null,
                },
          );
        } catch {
          notes.set(each, { status: "failed" });
        }
      }),
    );
    setRead({ status: "read", notes });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [io, pathsKey]);
  useEffect(() => {
    void load();
  }, [load, conversation.last?.at]);

  // Who has read the reader's own note here: opening it keeps this reader's read too, asked again while it stays open.
  const [reads, setReads] = useState<readonly MailRead[]>([]);
  useEffect(() => {
    setReads([]);
    if (io.reads === undefined || combined !== undefined) return;
    let live = true;
    const ask = () =>
      void io
        .reads?.(path)
        .then((answer) => live && answer !== null && setReads(answer))
        .catch(() => undefined);
    ask();
    const timer = setInterval(ask, READS_REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [io, path, conversation.last?.at, combined === undefined]);

  const noteOf = (each: string): NoteRead | undefined => (read.status === "read" ? read.notes.get(each) : undefined);
  const home = noteOf(path);
  const notesRead = useMemo(
    () => (read.status === "read" ? [...read.notes].flatMap(([each, note]) => (note.status === "read" ? [{ path: each, events: note.events }] : [])) : []),
    [read],
  );
  const threaded = useMemo(() => threadsOf(notesRead), [notesRead]);
  const all = useMemo(
    () => notesRead.flatMap((note) => note.events.filter((event) => event.kind === "mail").map((event) => ({ ...event, path: note.path }))),
    [notesRead],
  );
  const lines = useMemo(() => messageLines(threaded.top), [threaded]);

  // Read receipts on the reader's own note's lines in the conversation, named again as the bot directory fills.
  const botDirectory = useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const receipts = useMemo(() => {
    const own = threaded.top.filter((message) => message.path === path);
    const byIndex = receiptsFor(own, reads, me);
    const out = new Map<string, Receipt | "unread">();
    for (const [index, receipt] of byIndex) out.set(messageKey(own[index]!), receipt);
    return out;
    // `botDirectory` stands for the bot directory `receiptsFor` reads: a receipt is named again once it fills.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threaded, path, reads, me, botDirectory]);
  // A name's app in this mail, its newest line's, for its face in the head.
  const appOf = useCallback(
    (name: string) => [...all].reverse().find((event) => event.from === name)?.app ?? conversation.apps?.[name] ?? null,
    [all, conversation.apps],
  );
  // Where each thread stands, by its opener (`threads.ts` `threadStates`): an ask says whom it waits on and for how long,
  // or that it was answered; a thread someone closed is dimmed and says so. A note to everyone that closed itself after
  // a quiet day says nothing, so mail from before threads reads as it did.
  const states = useMemo(() => threadStates(notesRead), [notesRead]);
  // A note's ask to everyone from before threads, still owed by the area or the bot the note is for (`mail.cjs`
  // `openAsk`, the artboards of 2026-11-28): said the old way, since a line to everyone waits on nobody by name.
  const owed = useMemo(() => {
    const out = new Map<string, string>();
    for (const note of notesRead) {
      const ask = openAsk(note.events, note.path);
      if (ask === null || ask.to !== "everyone") continue;
      const slug = withoutTextExtension(note.path.slice(note.path.lastIndexOf("/") + 1));
      const sender = conversation.joined.find((name) => cardSlug(name) === slug) ?? slug;
      const on = waitingOnOf(ask, placeOf(note.path, areasFolderNow()), sender, me);
      if (on !== null) out.set(messageKey({ path: note.path, at: ask.at }), `Waiting on ${on} · ${waitedFor(agoLabel(ask.at))}`);
    }
    return out;
  }, [notesRead, conversation.joined, me]);
  const shownState = (key: string) => {
    const thread = states.get(key);
    const legacy = owed.get(key);
    if (legacy !== undefined) return { words: { words: legacy, tone: "warn" as const }, dim: false };
    if (thread === undefined || (thread.kind === "note" && (thread.state !== "closed" || thread.auto))) return null;
    // A line from before threads (no topic, nobody replied) says nothing about where it stands.
    if (thread.topic === null && thread.replies === 0 && thread.state !== "closed") return null;
    return { words: stateWords(thread, (name) => sideName(name, me)), dim: thread.state === "closed" && !thread.auto };
  };
  // Who is in this mail: the names that joined, else whoever wrote; the bot first, the reader last.
  const people = useMemo(() => {
    const names = conversation.joined.length > 0 ? [...conversation.joined] : [...new Set(all.map((event) => event.from))];
    if (bot !== null && !names.some((name) => cardSlug(name) === bot)) names.unshift(bot);
    const rank = (name: string) => (bot !== null && cardSlug(name) === bot ? 0 : isMe(name, me) ? 2 : 1);
    return names.sort((a, b) => rank(a) - rank(b));
  }, [conversation.joined, all, bot, me]);

  // The thread open beside the conversation, by its root's key; a search hit in a reply opens its thread.
  const [openRoot, setOpenRoot] = useState<string | null>(null);
  const focusKey = focus === null ? null : messageKey(focus);
  useEffect(() => {
    setOpenRoot(null);
    if (focus === null) return;
    const hit = all.find((message) => message.path === focus.path && message.at === focus.at);
    if (hit?.replyTo) setOpenRoot(messageKey({ path: hit.path, at: hit.replyTo }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathsKey, focusKey, all.length > 0]);
  const rootMessage = openRoot === null ? null : (threaded.top.find((message) => messageKey(message) === openRoot) ?? null);

  // A conversation opens at its newest message, and stays there as lines land while the reader is at the end; one
  // scrolled up to read back is left where it is (Dev2, 2026-11-28: clicking a mail "opens at the top of the convo and
  // not the end"). A search hit opens at its line instead.
  const scroller = useRef<ScrollView>(null);
  const atEnd = useRef(true);
  const placed = useRef(new Map<string, number>());
  useEffect(() => {
    atEnd.current = focusKey === null;
  }, [pathsKey, focusKey]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    atEnd.current = readingAtEnd(event.nativeEvent);
  }, []);
  const toEnd = useCallback(() => {
    if (atEnd.current) return scroller.current?.scrollToEnd({ animated: false });
    if (focusKey === null) return;
    const y = placed.current.get(focusKey) ?? placed.current.get(openRoot ?? "");
    if (y !== undefined) scroller.current?.scrollTo({ y: Math.max(0, y - 48), animated: false });
  }, [focusKey, openRoot]);

  const sendTo = useCallback(
    async (target: string, words: string, replyTo?: string): Promise<string | null> =>
      me === undefined ? "Sign in to write here." : await sendMailLine(io, target, me, words, replyTo),
    [io, me],
  );
  const sent = useCallback(async () => {
    atEnd.current = true;
    await load();
    onSent();
  }, [load, onSent]);

  const canWriteIn = (each: string) => {
    const note = noteOf(each);
    if (combined !== undefined || me === undefined || note?.status !== "read" || note.readOnly) return false;
    return note.memo === null || mayPost(note.memo.posters, { person: me });
  };
  /** What the box says instead of taking words, in a memo the reader may not post in. */
  const closedIn = (each: string): string | undefined => {
    const note = noteOf(each);
    if (note?.status !== "read" || note.memo === null || canWriteIn(each)) return undefined;
    return `Read-only. Only ${postersWords(note.memo.posters)} can post here.`;
  };
  /** Who can read the note a box writes into, said under the box before anything is sent (agent mail v2, change 10). */
  const readersIn = (each: string): string | undefined => {
    const note = noteOf(each);
    if (note?.status !== "read" || note.audience === null) return undefined;
    return readersLine(note.audience, audienceContextOf(slug, null, false));
  };
  // A conversation between two positions (SUPA-234): its head names both seats with both holders, and an open ask
  // offers Reply in thread and Start separate topic (`PositionAskActions.tsx`).
  const seatsVersion = usePositionNamesVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const seats = useMemo(() => positionPairOf(path), [path, seatsVersion]);
  const headTitle = seats === null ? conversation.title : `${seats[0].title} ↔ ${seats[1].title}`;
  const holders = seats === null ? null : seats.map((side) => (side.known ? `${side.title} · ${side.holder ?? "vacant"}` : side.title).replace(/ /g, "\u00a0")).join("  /  ");
  const openAsks: AskChoice[] =
    seats === null
      ? []
      : [...states]
          .filter(([, thread]) => thread.kind === "ask" && thread.state === "waiting")
          .map(([key, thread]) => ({ key, words: [thread.topic ?? thread.excerpt, sideName(thread.from, me), clockLabel(thread.at)].filter((part) => part !== "").join(" · ") }));
  // The actions belong to asks this reader or their seat owes (Needs action), never to their own outgoing asks; only
  // the newest of those is solid, so a view never holds more than one solid button (the rubric's automatic fail).
  const owedKeys = seats === null ? [] : [...states].filter(([, thread]) => thread.kind === "ask" && thread.state === "waiting" && isMine(thread.waitingOn, me)).map(([key]) => key);
  const solidKey = owedKeys[owedKeys.length - 1];
  // The mock's filters (`askFilters.ts`), on a position conversation: Unread, Needs action, Waiting on others.
  const [filter, setFilter] = useState<AskFilter | null>(null);
  const [seenAtOpen] = useState(seenAt);
  const shownLines = filter === null ? lines : lines.filter(({ event }) => lineShown(event, states.get(messageKey(event)), filter, me, seenAtOpen));
  // Private DM: the other seat's holder, when the reader holds one seat of the two and the other is held.
  const privateWith = seats === null ? null : seats.find((side) => side.actor !== undefined && !isMine(side.actor, me) && seats.some((each) => each !== side && isMine(each.actor, me))) ?? null;
  const [privateSaid, setPrivateSaid] = useState("");
  const failed = read.status === "read" && [...read.notes.values()].every((note) => note.status === "failed");
  const sealed = home?.status === "sealed";

  const panel =
    rootMessage === null ? null : (
      <ThreadPanel
        root={rootMessage}
        replies={threaded.replies.get(openRoot!) ?? []}
        title={headTitle}
        me={me}
        faceOf={faceOf}
        canWrite={canWriteIn(rootMessage.path)}
        {...(closedIn(rootMessage.path) === undefined ? {} : { closed: closedIn(rootMessage.path) })}
        {...(readersIn(rootMessage.path) === undefined ? {} : { readers: readersIn(rootMessage.path) })}
        focus={focusKey}
        bar={MAIL_BAR}
        phone={!wide}
        {...(onSender ? { onSender } : {})}
        onClose={() => setOpenRoot(null)}
        onReply={async (words, also) => {
          const failure = await sendTo(rootMessage.path, words, rootMessage.at);
          if (failure === null && also) await sendTo(path, words);
          if (failure === null) await sent();
          return failure;
        }}
      />
    );
  if (!wide && panel !== null) return <View style={styles.thread}>{panel}</View>;

  const conversationView = (
    <View style={styles.thread} testID="mail-thread">
      {onBack !== undefined ? (
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to Agent Mail" style={styles.back} testID="mail-back">
          <Text variant="treeMeta" style={styles.link}>
            ‹ Agent Mail
          </Text>
        </Pressable>
      ) : null}
      <View style={[styles.head, onClose !== undefined && styles.headBar]}>
        <View style={styles.faces} aria-hidden>
          {people.slice(0, 3).map((name, at) => (
            <OwnerFace key={name} face={faceOf(name, appOf(name))} size={at === 0 ? 34 : 24} />
          ))}
        </View>
        <View style={styles.grow}>
          <Text variant="tree" style={styles.title} numberOfLines={seats === null ? 1 : 2} testID="mail-title">
            {headTitle}
          </Text>
          {holders !== null ? (
            <Text variant="treeMeta" style={styles.muted} numberOfLines={2} testID="mail-seats">
              {holders}
            </Text>
          ) : null}
          {holders !== null ? null : (
          <Text variant="treeMeta" style={styles.muted} numberOfLines={conversation.pinned === true ? 2 : 1} testID="mail-people">
            {combined !== undefined ? `Combined history · ${combined.chats} ${combined.chats === 1 ? "chat" : "chats"}` : conversation.pinned === true ? BOARD_AUDIENCE : listedNames(people.map((name) => sideName(name, me)))}
          </Text>
          )}
        </View>
        {combined !== undefined ? null : (
        <Button kind="quiet" size="sm" label="Open note" style={{ alignSelf: "center" }} onPress={() => onOpenNote(path)} testID="mail-open-note" />
        )}
        {onClose !== undefined ? (
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close Agent Mail"
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.close, hovered && styles.hover]}
            testID="mail-close"
          >
            <Text variant="treeMeta" style={styles.muted}>
              Close
            </Text>
          </Pressable>
        ) : null}
      </View>
      {seats !== null ? <AskFilterRow filter={filter} onFilter={setFilter} /> : null}
      <ScrollView
        ref={scroller}
        style={styles.messages}
        contentContainerStyle={styles.messagesInner}
        onScroll={onScroll}
        scrollEventThrottle={64}
        onContentSizeChange={toEnd}
        onLayout={toEnd}
        testID="mail-messages"
      >
        {read.status === "reading" ? (
          <Text variant="treeMeta" style={[styles.muted, styles.notice]}>
            Reading…
          </Text>
        ) : null}
        {failed ? (
          <Text variant="treeMeta" style={[styles.muted, styles.notice]}>
            This mail couldn't be read just now.
          </Text>
        ) : null}
        {sealed ? (
          <Text variant="treeMeta" style={[styles.muted, styles.notice]}>
            This note is encrypted: open it to read its mail.
          </Text>
        ) : null}
        {filter !== null && shownLines.length === 0 && read.status === "read" ? (
          <Text variant="treeMeta" style={[styles.muted, styles.notice]} testID="mail-filter-empty">
            {emptyFilterWords(filter)}
          </Text>
        ) : null}
        {shownLines.map(({ event, header: lineHeader, day }, at) => {
          const key = messageKey(event);
          // Under a filter a line can follow one it did not follow before: it then says who wrote it again.
          const header = filter === null ? lineHeader : lineHeader || shownLines[at - 1]?.event.from !== event.from;
          // In a combined history a line says which conversation it is in whenever that changes.
          const source = combined !== undefined && (header || shownLines[at - 1]?.event.path !== event.path) ? event.path : null;
          const replies = threaded.replies.get(key);
          const state = shownState(key);
          return (
            <View key={key} style={state?.dim ? styles.closed : undefined} onLayout={(layout: LayoutChangeEvent) => placed.current.set(key, layout.nativeEvent.layout.y)}>
              <MailMessage
                message={event}
                header={header}
                day={day}
                me={me}
                faceOf={faceOf}
                focused={focusKey === key || openRoot === key}
                {...(onSender ? { onSender } : {})}
                {...(canWriteIn(event.path) && replies === undefined ? { onReply: () => setOpenRoot(key) } : {})}
              >
                {source !== null && combined !== undefined ? (
                  <TextLink label={`in ${combined.sourceTitle(source)}`} onPress={() => combined.onSource(source)} testID="mail-source" />
                ) : null}
                {replies !== undefined ? (
                  <RepliesLink replies={replies} open={openRoot === key} faceOf={faceOf} onPress={() => setOpenRoot(openRoot === key ? null : key)} />
                ) : null}
                {state !== null ? (
                  <View style={styles.owed}>
                    <ThreadState state={state.words} testID={state.words.tone === "warn" ? "mail-waiting" : "mail-thread-state"} />
                  </View>
                ) : null}
                {seats !== null && canWriteIn(event.path) && owedKeys.includes(key) ? (
                  <PositionAskActions solid={key === solidKey} choices={openAsks} onReply={() => setOpenRoot(key)} onPick={(picked) => setOpenRoot(picked)} onSeparate={() => setOpenRoot(null)} />
                ) : null}
              </MailMessage>
              <ReadReceipt receipt={receipts.get(key)} faceOf={faceOf} />
            </View>
          );
        })}
      </ScrollView>
      {privateWith !== null && privateWith.actor !== undefined ? (
        <View style={styles.privateRow} testID="mail-private">
          <Button
            kind="quiet"
            size="md"
            label="Private DM · individual only"
            onPress={() => {
              const opened = onPrivate?.(privateWith.actor!) ?? false;
              setPrivateSaid(opened ? "" : `No private mail with ${privateWith.holder ?? privateWith.title} yet. Write to them from their card; only the two of you will read it.`);
            }}
            testID="mail-private-open"
          />
          <Text variant="treeMeta" style={styles.muted} aria-live="polite" testID="mail-private-said">
            {privateSaid !== "" ? privateSaid : "Only named participants. No role history or approvals."}
          </Text>
        </View>
      ) : null}
      {combined !== undefined ? null : (
      <MailComposer
        canWrite={canWriteIn(path)}
        {...(closedIn(path) === undefined ? {} : { closed: closedIn(path) })}
        {...(readersIn(path) === undefined ? {} : { readers: readersIn(path) })}
        label={`Write to ${conversation.other}`}
        placeholder={`Write to ${conversation.other}…`}
        onSend={async (words) => {
          const failure = await sendTo(path, words);
          if (failure === null) await sent();
          return failure;
        }}
      />
      )}
    </View>
  );
  if (panel === null) return conversationView;
  return (
    <View style={styles.split}>
      {conversationView}
      {panel}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    privateRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2, paddingHorizontal: space.x4, paddingTop: space.x2 },
    owed: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x1,
      marginTop: space.x1,
    },
    closed: { opacity: 0.55 },
    thread: { flex: 1, minHeight: 0, minWidth: 0 },
    split: { flex: 1, flexDirection: "row", minHeight: 0 },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingHorizontal: space.x4,
      paddingVertical: space.x2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    headBar: { height: MAIL_BAR, paddingVertical: 0 },
    faces: { flexDirection: "row", alignItems: "flex-end", gap: space.x1 },
    back: { paddingHorizontal: space.x4, paddingTop: space.x2 },
    hover: { backgroundColor: colors.chrome },
    close: {
      paddingVertical: space.x1,
      paddingHorizontal: space.x2,
      borderRadius: radii.control,
    },
    link: { color: colors.noteLink },
    // The thread's title: sans 17 semibold, like the side panel's h5 in the mock (rules.md), with the muted line under it.
    title: { fontWeight: "600", fontSize: touchType.lede },
    muted: { color: colors.muted },
    grow: { flexGrow: 1, flexShrink: 1, gap: 2 },
    messages: { flex: 1 },
    messagesInner: { paddingVertical: space.x3 },
    notice: { paddingHorizontal: space.x4 },
    receipt: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: space.x4 + 32 + space.x3,
      paddingRight: space.x4,
      paddingTop: 4,
      paddingBottom: space.x2,
    },
    receiptFaces: { flexDirection: "row", gap: 2 },
  });

/**
 * Under a message: who had read it last, by face and name, and when the newest of them did; or, under the reader's own
 * newest word, that nobody has yet (`receipts.ts`, the boards Dev approved on 2026-11-26). Read as one sentence.
 */
function ReadReceipt({ receipt, faceOf }: { receipt: Receipt | "unread" | undefined; faceOf: FaceOf }) {
  const styles = useThemedStyles(makeStyles);
  if (receipt === undefined) return null;
  if (receipt === "unread") {
    return (
      <View style={styles.receipt} accessible accessibilityLabel="Not read yet" testID="mail-not-read">
        <Text variant="treeMeta" style={styles.muted}>
          Not read yet
        </Text>
      </View>
    );
  }
  const words = readByWords(receipt.readers);
  const time = clockLabel(new Date(receipt.at).toISOString());
  return (
    <View style={styles.receipt} accessible accessibilityLabel={`${words}, ${time}`} testID="mail-read">
      <View style={styles.receiptFaces} aria-hidden>
        {receipt.readers.slice(0, 3).map((reader, at) =>
          reader.unbound !== undefined ? (
            <UnboundFace key={`${reader.label}|${at}`} person={reader.unbound} size={16} />
          ) : (
            <OwnerFace key={`${reader.label}|${at}`} face={faceOf(reader.face.name, reader.face.app)} size={16} />
          ),
        )}
      </View>
      <Text variant="treeMeta" style={styles.muted}>{`${words} · ${time}`}</Text>
    </View>
  );
}
