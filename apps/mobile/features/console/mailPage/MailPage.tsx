/**
 * The Mail page (the owner's boards, approved 2026-11-25: "yeah mail page looks good"): every conversation the reader
 * can see, newest first, with a view each for bots, areas and other notes. Drawn where a note would be (`?mail=1`,
 * `BrowseDocument`), so the tree stays beside it, and opened from the Mail button under the map on the right rail.
 *
 * The files stay where they are: a conversation is a note's ```mail block, and this page only gathers them
 * (`model.ts`, from `/files/mail`). Open one and it reads like a thread, with a box that says it is mail, not a chat:
 * a bot answers when it answers, and what it thinks in between stays in its own app. On a phone the list is the page
 * and a conversation takes the whole screen.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useFieldFont } from "../../design/fieldFont";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { agoLabel } from "../files/mail/model";
import { MAIL_VIEWS, groupsFor, isMe, sideName, waitedFor, waitingCount, type Conversation, type MailView } from "./model";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { cardSlug } from "../files/folderPage/areas/seat";
import { useBotFaces, type FaceOf } from "./useBotFaces";
import { onWantedThread, takeWantedThread, type MailRoute } from "./MailRouteContext";
import { MAIL_BAR, MailThread, type MailFocus, type MailHit, type MailNoteIO } from "./MailThread";
import { useConversations } from "./useConversations";
import { useMailIO } from "./useMailIO";
import { MailHits } from "./MailHits";
import { mailboxNames, mailboxQuery, suggestedMailboxes } from "./mailQuery";
import type { MailNoteRow } from "./model";
import { areasFolderNow } from "../files/jobIcons/jobFoldersNow";
import { FaceRow } from "./FaceRow";
import { MAIL_ROWS, firstRows, nearEnd } from "./listWindow";
import { areaFacets, botFacets, combinedConversation, facetOf, inFacet } from "./facets";

/** The combined history's place in the selection: never a note's path. */
const COMBINED = "\u0000combined";

export function MailPage({
  route,
  compact,
  onOpen,
  onClose,
  fixture,
}: {
  route: MailRoute;
  compact: boolean;
  onOpen: (path: string) => void;
  onClose: () => void;
  /** The e2e fixture's notes and their text, in place of the gateway (`features/e2e/MailPageFixture.tsx`). */
  fixture?: { load: () => Promise<{ notes: MailNoteRow[]; complete: boolean }>; io: MailNoteIO };
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const fieldFont = useFieldFont(pointerType.ui);
  const { state, conversations, refresh, markSeen } = useConversations(route, fixture?.load);
  const appIO = useMailIO(route.workspaceId);
  const io = fixture?.io ?? appIO;
  const faceOf = useBotFaces(conversations, io, route.workspaceId);
  const [view, setView] = useState<MailView>("all");
  // The bot or area picked on the face row (`facets.ts`), on Bots and Areas only.
  const [facet, setFacet] = useState<string | null>(null);
  // A conversation asked for from outside (a bot panel's "Open your mail with …") opens first, and a later ask switches.
  const [selected, setSelected] = useState<string | null>(() => takeWantedThread());
  // Agent Mail's own search (Dev2, 2026-11-28: "agent mail needs its own search"): the lines holding the words, in
  // mail the reader may see, asked of the gateway a moment after typing stops; a hit opens its conversation there.
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<readonly MailHit[] | null>(null);
  const [focus, setFocus] = useState<MailFocus | null>(null);
  const searching = query.trim().length >= SEARCH_MIN;
  // Held in a ref: a new IO from a re-render must not ask the same words again.
  const searchOf = useRef(io.search);
  searchOf.current = io.search;
  useEffect(() => {
    setHits(null);
    if (!searching || searchOf.current === undefined) return;
    let live = true;
    const timer = setTimeout(() => void searchOf.current?.(query.trim()).then((found) => live && setHits(found ?? [])).catch(() => live && setHits([])), SEARCH_WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, searching]);
  useEffect(
    () =>
      onWantedThread((path) => {
        takeWantedThread();
        setView("all");
        setFacet(null);
        setFocus(null);
        setSelected(path);
      }),
    [],
  );
  // Asked again as the page opens, so it never shows a two-minute-old list.
  useEffect(() => refresh(), [refresh]);
  const faceView = view === "bots" || view === "areas" ? view : null;
  const facets = useMemo(
    () => (faceView === "bots" ? botFacets(conversations) : faceView === "areas" ? areaFacets(conversations, areasFolderNow()) : []),
    [faceView, conversations],
  );
  const picked = faceView === null ? null : facetOf(facets, facet);
  // A pick narrows the list to its conversations, newest first, and opens their combined history before any one of them.
  const groups = useMemo(
    () => (picked !== null && faceView !== null ? groupsFor("all", conversations.filter((each) => inFacet(each, faceView, picked.key))) : groupsFor(view, conversations)),
    [picked, faceView, view, conversations],
  );
  const combined = useMemo(() => (picked !== null && faceView !== null ? combinedConversation(picked, conversations, faceView) : null), [picked, faceView, conversations]);
  const showCombined = combined !== null && (selected === COMBINED || (selected === null && !compact));
  const owed = useMemo(() => waitingCount(conversations), [conversations]);
  const shown = groups.flatMap((group) => group.conversations);
  // The list draws its newest rows first and more as it is scrolled (`listWindow.ts`); a new view or pick starts again.
  const [rows, setRows] = useState(MAIL_ROWS);
  useEffect(() => setRows(MAIL_ROWS), [view, facet]);
  const drawn = useMemo(() => firstRows(groups, rows), [groups, rows]);
  const more = drawn.hidden > 0 ? () => setRows((count) => count + MAIL_ROWS) : null;
  const onListScroll = (event: { nativeEvent: Parameters<typeof nearEnd>[0] }) => {
    if (more !== null && nearEnd(event.nativeEvent)) more();
  };
  // A wide page reads the newest at once; a phone waits for a tap.
  const open = showCombined
    ? undefined
    : selected !== null
      ? conversations.find((each) => (each.paths ?? [each.path]).includes(selected))
      : compact || picked !== null
        ? undefined
        : shown[0];
  useEffect(() => {
    const at = open?.last?.at;
    if (open === undefined || at === undefined) return;
    for (const path of open.paths ?? [open.path]) markSeen(path, at);
  }, [open, markSeen]);
  const pick = (path: string | null, at: MailFocus | null = null) => {
    setFocus(at);
    setSelected(path);
  };
  // Every sender the reader's mail holds, for "Poke Bot: Sent, Received" as their name is typed.
  const mailboxes = useMemo(() => mailboxNames(conversations), [conversations]);
  /** Shows a search, e.g. everything one mailbox sent; on a phone the list, where the hits are, comes back. */
  const showQuery = (next: string) => {
    setQuery(next);
    setFocus(null);
    if (compact) setSelected(null);
  };

  const titleOf = (path: string) => conversations.find((each) => (each.paths ?? [each.path]).includes(path))?.title ?? path;
  const combinedThread =
    showCombined && combined !== null ? (
      <MailThread
        key={`combined:${picked?.key ?? ""}`}
        conversation={combined}
        io={io}
        {...(route.me === undefined ? {} : { me: route.me })}
        onOpenNote={onOpen}
        onSent={refresh}
        faceOf={faceOf}
        wide={!compact}
        combined={{ chats: shown.length, sourceTitle: titleOf, onSource: (path) => pick(path) }}
        onSender={(from) => showQuery(mailboxQuery("from", from))}
        {...(compact ? { onBack: () => pick(null) } : { onClose })}
      />
    ) : null;
  const thread =
    open === undefined ? combinedThread : (
      <MailThread
        key={open.path}
        conversation={open}
        io={io}
        {...(route.me === undefined ? {} : { me: route.me })}
        onOpenNote={onOpen}
        onSent={refresh}
        faceOf={faceOf}
        focus={focus !== null && (open.paths ?? [open.path]).includes(focus.path) ? focus : null}
        wide={!compact}
        onSender={(from) => showQuery(mailboxQuery("from", from))}
        {...(compact ? { onBack: () => pick(null) } : { onClose })}
      />
    );
  if (compact && thread !== null) return <View style={styles.page}>{thread}</View>;

  const found = searching ? (
    <MailHits
      query={query}
      hits={hits}
      suggested={suggestedMailboxes(query, mailboxes, route.me)}
      conversations={conversations}
      me={route.me}
      faceOf={faceOf}
      focus={focus}
      onPick={(hit) => pick(hit.path, { path: hit.path, at: hit.at })}
      onQuery={showQuery}
    />
  ) : null;

  const list = found ?? (
    <View style={styles.list} testID="mail-list">
      {state.status === "loading" ? (
        <Text variant="treeMeta" style={styles.muted}>
          Gathering mail…
        </Text>
      ) : state.status === "unavailable" ? (
        state.retrying ? (
          <Text variant="treeMeta" style={styles.muted} testID="mail-retrying">
            Mail is taking longer than usual to load. Trying again…
          </Text>
        ) : (
          <Text variant="treeMeta" style={styles.muted} testID="mail-unavailable">
            Mail can't be gathered for this workspace yet. Each area's and bot's mail is still on its own page.
          </Text>
        )
      ) : shown.length === 0 ? (
        <Text variant="treeMeta" style={styles.muted} testID="mail-empty">
          {view === "all" ? "No mail yet." : view === "waiting" ? "Nothing is waiting on an answer." : view === "bots" ? "No mail with a bot yet." : view === "areas" ? "No area mail yet." : "No note has mail yet."}
        </Text>
      ) : null}
      {picked !== null && combined !== null ? (
        <Pressable
          onPress={() => pick(COMBINED)}
          accessibilityRole="button"
          accessibilityLabel={`${picked.label}, combined history`}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (hovered || showCombined) && styles.rowOn]}
          testID="mail-combined-row"
        >
          <View style={styles.rowFaces} aria-hidden>
            {faceView === "bots" ? <OwnerFace face={faceOf(picked.key)} size={ROW_FACE} /> : null}
          </View>
          <View style={[styles.rowText, styles.grow]}>
            <Text variant="tree" numberOfLines={1} style={[styles.name, styles.combinedWord]}>
              Combined history
            </Text>
            <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
              {`All of ${picked.label}'s mail, ${shown.length} ${shown.length === 1 ? "chat" : "chats"}`}
            </Text>
          </View>
        </Pressable>
      ) : null}
      {drawn.groups.map((group) => (
        <View key={group.key} style={styles.group}>
          {group.title !== "" ? (
            <Text variant="treeMeta" style={styles.groupTitle}>
              {group.title}
            </Text>
          ) : null}
          {group.conversations.map((each) => (
            <MailRow key={`${group.key}:${each.path}`} conversation={each} selected={open?.path === each.path} me={route.me} faceOf={faceOf} onPress={() => pick(each.path)} />
          ))}
        </View>
      ))}
      {more !== null ? (
        <Pressable onPress={more} accessibilityRole="button" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, hovered && styles.rowOn]} testID="mail-more">
          <Text variant="treeMeta" style={styles.muted}>
            {`Show ${Math.min(MAIL_ROWS, drawn.hidden)} more of ${drawn.hidden}`}
          </Text>
        </Pressable>
      ) : null}
      {state.status === "ready" && !state.complete ? (
        <Text variant="treeMeta" style={styles.muted}>
          Still gathering: more mail shows when you look again.
        </Text>
      ) : null}
    </View>
  );

  const close = (
    <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close Agent Mail" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.close, hovered && styles.closeHover]} testID="mail-close">
      <Text variant="treeMeta" style={styles.muted}>
        Close
      </Text>
    </Pressable>
  );
  const search = (
    <View style={styles.search}>
      <TextInput
        value={query}
        onChangeText={(next) => {
          setQuery(next);
          setFocus(null);
        }}
        placeholder="Search mail, or from:name"
        placeholderTextColor={colors.muted}
        accessibilityLabel="Search Agent Mail"
        style={[styles.searchInput, fieldFont]}
        testID="mail-search"
      />
      {query !== "" ? (
        <Pressable onPress={() => setQuery("")} accessibilityRole="button" accessibilityLabel="Clear the search" style={styles.searchClear} testID="mail-search-clear">
          <Text variant="treeMeta" style={styles.muted}>
            ×
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
  const views = (
    <View style={styles.views} role="tablist">
      {MAIL_VIEWS.map((each) => (
        <Pressable
          key={each.id}
          role="tab"
          aria-selected={view === each.id}
          accessibilityLabel={each.id === "waiting" ? `Waiting, ${owed} ${owed === 1 ? "conversation" : "conversations"}` : each.label}
          onPress={() => {
            setView(each.id);
            setFacet(null);
            setQuery("");
            pick(null);
          }}
          style={[styles.view, view === each.id && styles.viewOn]}
          testID={`mail-view-${each.id}`}
        >
          <Text variant="treeMeta" style={view === each.id ? styles.viewWordOn : styles.muted}>
            {each.label}
          </Text>
          {each.id === "waiting" && owed > 0 ? (
            <Text variant="treeMeta" style={view === each.id ? styles.viewWordOn : styles.waitCount} testID="mail-waiting-count">
              {owed}
            </Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  );

  const faceRow =
    faceView !== null && !searching && facets.length > 0 ? (
      <FaceRow
        view={faceView}
        facets={facets}
        picked={picked?.key ?? null}
        faceOf={faceOf}
        onPick={(key) => {
          setFacet(key);
          pick(null);
        }}
      />
    ) : null;

  if (compact) {
    return (
      <View style={[styles.page, styles.pagePhone]} testID="mail-page">
        <View style={styles.head}>
          <Text variant="paneTitle">Agent Mail</Text>
          {close}
        </View>
        <View style={styles.viewsPhone}>{views}</View>
        {search}
        {faceRow}
        <ScrollView onScroll={onListScroll} scrollEventThrottle={200}>
          {list}
        </ScrollView>
      </View>
    );
  }
  /*
    One header row across the page (Dev2, 2026-11-26: "fix the headers on the page to be more integrated and united"):
    the list's head (the page's name and its views) and the thread's head (who the mail is with, Open note, Close) are
    the same height on one line, rather than a page title above a second header inside the thread.
  */
  return (
    <View style={styles.page} testID="mail-page">
      <View style={styles.column}>
        <View style={[styles.bar, styles.listHead]}>
          <Text variant="paneTitle">Agent Mail</Text>
          {views}
        </View>
        {search}
        {faceRow}
        <ScrollView style={styles.listScroll} onScroll={onListScroll} scrollEventThrottle={200}>
          {list}
        </ScrollView>
      </View>
      <View style={styles.reading}>
        {thread ?? (
          <View style={[styles.bar, styles.emptyHead]}>
            <Text variant="treeMeta" style={[styles.muted, styles.grow]}>
              Pick a conversation.
            </Text>
            {close}
          </View>
        )}
      </View>
    </View>
  );
}

function MailRow({
  conversation,
  selected,
  me,
  faceOf,
  onPress,
}: {
  conversation: Conversation;
  selected: boolean;
  me: string | undefined;
  faceOf: FaceOf;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { last } = conversation;
  // Who the mail is with, on the left as a messages list draws it (Dev2, 2026-11-26): the bot, else the others in it.
  const [first, second] = rowFaces(conversation, me);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${conversation.title}${conversation.fresh ? ", new" : ""}${conversation.waitingOn !== null && conversation.waiting ? `, waiting on ${conversation.waitingOn} for ${waitedFor(agoLabel(conversation.waiting.at))}` : ""}`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (hovered || selected) && styles.rowOn]}
      testID={`mail-row-${conversation.path}`}
    >
      <View style={styles.rowFaces} aria-hidden testID={`mail-row-face-${conversation.path}`}>
        {first !== undefined ? <OwnerFace face={faceOf(first, conversation.apps?.[first])} size={ROW_FACE} /> : null}
        {second !== undefined ? (
          <View style={styles.rowFaceSecond}>
            <OwnerFace face={faceOf(second, conversation.apps?.[second])} size={ROW_FACE_SECOND} />
          </View>
        ) : null}
      </View>
      <View style={[styles.rowText, styles.grow]}>
        <View style={styles.rowTop}>
          <Text variant="tree" numberOfLines={1} style={[styles.name, styles.grow]}>
            {conversation.title}
          </Text>
          <Text variant="treeMeta" style={styles.muted}>
            {last === null ? "" : agoLabel(last.at)}
          </Text>
          {conversation.fresh ? <View style={[styles.newDot, { backgroundColor: colors.ok }]} testID={`mail-new-${conversation.path}`} /> : null}
        </View>
        {conversation.waitingOn !== null && conversation.waiting ? (
          // An ask owed an answer says who owes it and for how long, in place of the newest line (the artboards, 2026-11-28).
          <View style={styles.waitLine} testID={`mail-waiting-${conversation.path}`}>
            <View style={[styles.waitDot, { backgroundColor: colors.warn }]} />
            {/* The name gives way before the age does: how long it has waited is what to chase. */}
            <Text variant="treeMeta" numberOfLines={1} style={[styles.waitWord, styles.shrink]}>
              {`Waiting on ${conversation.waitingOn}`}
            </Text>
            <Text variant="treeMeta" numberOfLines={1} style={[styles.waitWord, styles.keep]}>
              {`· ${waitedFor(agoLabel(conversation.waiting.at))}`}
            </Text>
          </View>
        ) : (
          <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
            {last === null ? conversation.where : `${sideName(last.from, me)}: ${last.text.replace(/^\[topic: [^\]\n]*\] ?/, "")}`}
          </Text>
        )}
        {(conversation.threads ?? 0) > 0 ? (
          <View style={styles.chip} testID={`mail-threads-${conversation.path}`}>
            <Text variant="treeMeta" style={styles.chipWord}>
              {`${conversation.threads} ${conversation.threads === 1 ? "thread" : "threads"}`}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const ROW_FACE = 36;
/** Letters typed before Agent Mail searches, and how long after the last one it asks. */
const SEARCH_MIN = 2;
const SEARCH_WAIT_MS = 250;
const ROW_FACE_SECOND = 18;

/** The faces a row leads with: the bot first, then whoever else is in the mail, never the reader unless alone. */
export function rowFaces(conversation: Pick<Conversation, "place" | "joined" | "last">, me: string | undefined): string[] {
  const names = [...conversation.joined];
  if (conversation.last !== null && !names.includes(conversation.last.from)) names.push(conversation.last.from);
  const others = names.filter((name) => !isMe(name, me));
  if (conversation.place.kind === "bot") {
    const bot = conversation.place.bot;
    return [bot, ...others.filter((name) => cardSlug(name) !== bot)].slice(0, 2);
  }
  return (others.length > 0 ? others : names).slice(0, 2);
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, flexDirection: "row", minHeight: 0 },
    pagePhone: { flexDirection: "column", gap: space.x2, paddingTop: space.x2 },
    column: { width: 360, flexShrink: 0, minHeight: 0, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.line },
    bar: { height: MAIL_BAR, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, paddingHorizontal: space.x4 },
    listHead: { justifyContent: "center", gap: space.x2 },
    emptyHead: { flexDirection: "row", alignItems: "center" },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.x4 },
    close: { paddingVertical: space.x1, paddingHorizontal: space.x2, borderRadius: radii.control },
    closeHover: { backgroundColor: colors.chrome },
    muted: { color: colors.muted },
    views: { flexDirection: "row", gap: space.x4 },
    viewsPhone: { paddingHorizontal: space.x4 },
    // Tabs underlined, not pills (the boards Dev2 approved, 2026-11-28).
    view: { flexDirection: "row", alignItems: "center", gap: space.x1, paddingVertical: space.x1, borderBottomWidth: 2, borderBottomColor: "transparent" },
    viewOn: { borderBottomColor: colors.text },
    viewWordOn: { color: colors.text, fontWeight: "700" },
    search: { flexDirection: "row", alignItems: "center", marginHorizontal: space.x4, marginTop: space.x3, marginBottom: space.x1, borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, backgroundColor: colors.cardSurface, paddingHorizontal: space.x3 },
    searchInput: { flex: 1, minWidth: 0, paddingVertical: space.x2, color: colors.text },
    searchClear: { paddingHorizontal: space.x1 },
    chip: { alignSelf: "flex-start", marginTop: 4, paddingHorizontal: space.x2, paddingVertical: 1, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line },
    chipWord: { color: colors.muted, fontWeight: "600" },
    listScroll: { flex: 1 },
    list: { paddingHorizontal: space.x4, paddingVertical: space.x2, gap: 2 },
    reading: { flex: 1, minWidth: 0 },
    group: { gap: 2, marginBottom: space.x2 },
    groupTitle: { color: colors.muted, textTransform: "uppercase", letterSpacing: 0.4, fontSize: pointerType.meta, marginVertical: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowFaces: { width: ROW_FACE, height: ROW_FACE },
    rowFaceSecond: { position: "absolute", right: -4, bottom: -4, borderRadius: radii.pill, borderWidth: 2, borderColor: colors.ground },
    rowOn: { backgroundColor: colors.rowSelected },
    rowText: { gap: 2, minWidth: 0 },
    rowTop: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    grow: { flexGrow: 1, flexShrink: 1 },
    name: { fontWeight: "600" },
    combinedWord: { color: colors.accentText },
    newDot: { width: 8, height: 8, borderRadius: 4 },
    waitLine: { flexDirection: "row", alignItems: "center", minWidth: 0, gap: space.x1 },
    waitDot: { width: 6, height: 6, borderRadius: 3, marginRight: 2 },
    shrink: { flexShrink: 1, minWidth: 0 },
    keep: { flexShrink: 0 },
    waitWord: { color: colors.warnText },
    waitCount: { color: colors.warnText, fontWeight: "600" },
  });
