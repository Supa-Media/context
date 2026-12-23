/**
 * The Mail page (the owner's boards, approved 2026-11-25: "yeah mail page looks good"): every conversation the reader
 * can see, newest first, with a view each for bots, areas and other notes. Drawn where a note would be (`?mail=1`,
 * `BrowseDocument`), so the tree stays beside it, and opened from the Mail button under the map on the right rail.
 *
 * The files stay where they are: a conversation is a note's ```mail block, and this page only gathers them
 * (`model.ts`, from `/files/mail`). Open one and it reads like a thread, with a box that says it is mail, not a chat:
 * a bot answers when it answers, and what it thinks in between stays in its own app. On a phone the list is the page
 * and a conversation takes the whole screen.
 *
 * One inbox (projects/doc-collaboration, part 1): the tabs are All · Owed · Mail · Comments · Subscribed; Owed is what
 * the reader and their team owe (SUPA-226, `OwedList.tsx`). A comment for the
 * reader (`commentInbox.ts`) is a row like a mail row with the commented words under it, and opens as a comment item
 * with the reply box and Resolve (`CommentItem.tsx`). Today's views are pills under Mail.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useFieldFont } from "../../design/fieldFont";
import { Text } from "../../design/components/Text";
import { PageTitle } from "../../design/components/PageTitle";
import { pointerType } from "../../design/tokens";
import { useColors, useThemedStyles } from "../../design/theme";
import { SINCE, groupsFor, waitingCount, type Conversation, type MailView } from "./model";
import { conversationShown, emptyFilterWords, type AskFilter } from "./askFilters";
import { AskFilterRow } from "./AskFilterRow";
import { cardSlug } from "../files/folderPage/areas/seat";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { useBotFaces } from "./useBotFaces";
import { onWantedThread, takeWantedThread, type MailRoute } from "./MailRouteContext";
import { MailThread, type MailFocus, type MailHit, type MailNoteIO } from "./MailThread";
import { useConversations } from "./useConversations";
import { useMailIO } from "./useMailIO";
import type { MailLoad } from "./useMailNotes";
import { MailHits } from "./MailHits";
import { mailboxNames, mailboxQuery, suggestedMailboxes } from "./mailQuery";
import { areasFolderNow } from "../files/jobIcons/jobFoldersNow";
import { FaceRow } from "./FaceRow";
import { MAIL_ROWS, firstEntries, nearEnd } from "./listWindow";
import { areaFacets, botFacets, combinedConversation, facetOf, inFacet } from "./facets";
import { ROW_FACE, makeStyles } from "./mailPageStyles";
import { MailRow } from "./MailRow";
import { CommentRow } from "./CommentRow";
import { CommentItem } from "./CommentItem";
import { InboxTabs, MailPills } from "./InboxTabs";
import { commentKey, matchesQuery, unreadCount, type InboxTab } from "./commentInbox";
import { allGroups, commentGroups, fromMailGroups } from "./inboxList";
import { useCommentInbox } from "./useCommentInbox";
import { useCommentsAsk } from "../files/comments/useCommentsAsk";
import { wantThreadIn } from "../files/comments/wantedThread";
import type { CommentsAsk } from "../files/comments/commentsRoute";
import { OwedList } from "./OwedList";
import { ReviewPane } from "./ReviewPane";
import { isReviewRow } from "./reviewPane";
import { owedCount, type OwedItem } from "./owedInbox";
import { useOwed, useOwedAsk, type OwedAsk } from "./useOwed";
import { usePositionNames } from "./usePositionNames";

export { rowFaces } from "./MailRow";

/** The combined history's place in the selection: never a note's path. */
const COMBINED = "\u0000combined";

/** The e2e fixture's notes, their text and its comments door, in place of the gateway (`features/e2e/MailPageFixture.tsx`). */
export type MailPageFixtureProps = { load: MailLoad; io: MailNoteIO; ask?: CommentsAsk; owed?: OwedAsk };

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
  fixture?: MailPageFixtureProps;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const fieldFont = useFieldFont(compact ? 16 : pointerType.ui);
  const { state, conversations: everyConversation, refresh, markSeen, seen } = useConversations(route, fixture?.load);
  // The mock's filters under All and Mail (SUPA-234, `askFilters.ts`): Unread, Needs action, Waiting on others.
  const [askFilter, setAskFilter] = useState<AskFilter | null>(null);
  const conversations = useMemo(() => (askFilter === null ? everyConversation : everyConversation.filter((each) => conversationShown(each, askFilter, route.me))), [askFilter, everyConversation, route.me]);
  const appIO = useMailIO(route.workspaceId);
  const io = fixture?.io ?? appIO;
  const faceOf = useBotFaces(everyConversation, io, route.workspaceId);
  const appAsk = useCommentsAsk(fixture === undefined ? route.workspaceId : null, route.slug);
  const ask = fixture === undefined ? appAsk : (fixture.ask ?? null);
  const inbox = useCommentInbox(ask);
  const [tab, setTab] = useState<InboxTab>("all");
  // The Owed tab (SUPA-226, the unified inbox): the same `project_authority` owed and claim an agent calls over MCP.
  const appOwed = useOwedAsk(fixture === undefined ? route.workspaceId : null, route.slug);
  const owedInbox = useOwed(fixture === undefined ? appOwed : (fixture.owed ?? null), tab === "owed");
  // Seats by title and holder, never `pos-20` (`positionNames.ts`), from the same door's chart.
  usePositionNames(fixture === undefined ? appOwed : (fixture.owed ?? null));
  const [owedPicked, setOwedPicked] = useState<string | null>(null);
  // A position review picked on the Owed tab (SUPA-236): no note backs it, so it opens in the reading pane.
  const [review, setReview] = useState<OwedItem | null>(null);
  const owedAsk = fixture === undefined ? appOwed : (fixture.owed ?? null);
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
        setTab("all");
        setView("all");
        setFacet(null);
        setFocus(null);
        setSelected(path);
      }),
    [],
  );
  // Asked again as the page opens, so it never shows a two-minute-old list.
  useEffect(() => refresh(), [refresh]);
  const faceView = tab === "mail" && (view === "bots" || view === "areas") ? view : null;
  const facets = useMemo(
    () => (faceView === "bots" ? botFacets(everyConversation) : faceView === "areas" ? areaFacets(everyConversation, areasFolderNow()) : []),
    [faceView, everyConversation],
  );
  const picked = faceView === null ? null : facetOf(facets, facet);
  // A pick narrows the list to its conversations, newest first, and opens their combined history before any one of them.
  const groups = useMemo(() => {
    if (picked !== null && faceView !== null) return fromMailGroups(groupsFor("all", everyConversation.filter((each) => inFacet(each, faceView, picked.key))));
    if (tab === "mail") return fromMailGroups(groupsFor(view, conversations));
    if (tab === "all") return allGroups(conversations, askFilter === null ? inbox.items : askFilter === "unread" ? inbox.items.filter((each) => each.unread && !each.resolved) : []);
    if (tab === "owed") return [];
    return commentGroups(tab, inbox.items);
  }, [picked, faceView, tab, view, conversations, everyConversation, inbox.items, askFilter]);
  const combined = useMemo(() => (picked !== null && faceView !== null ? combinedConversation(picked, everyConversation, faceView) : null), [picked, faceView, everyConversation]);
  const showCombined = combined !== null && (selected === COMBINED || (selected === null && !compact));
  const owed = useMemo(() => waitingCount(everyConversation), [everyConversation]);
  const shown = groups.flatMap((group) => group.entries);
  // The list draws its newest rows first and more as it is scrolled (`listWindow.ts`); a new view or pick starts again.
  const [rows, setRows] = useState(MAIL_ROWS);
  useEffect(() => setRows(MAIL_ROWS), [tab, view, facet]);
  const drawn = useMemo(() => firstEntries(groups, rows), [groups, rows]);
  const more = drawn.hidden > 0 ? () => setRows((count) => count + MAIL_ROWS) : null;
  const onListScroll = (event: { nativeEvent: Parameters<typeof nearEnd>[0] }) => {
    if (more !== null && nearEnd(event.nativeEvent)) more();
  };
  // A wide page reads the newest at once; a phone waits for a tap.
  const first = selected === null && !compact && picked === null ? shown[0] : undefined;
  const openComment = showCombined
    ? undefined
    : selected !== null
      ? inbox.items.find((each) => commentKey(each) === selected)
      : first?.kind === "comment"
        ? first.item
        : undefined;
  const open = showCombined
    ? undefined
    : selected !== null
      ? everyConversation.find((each) => (each.paths ?? [each.path]).includes(selected))
      : first?.kind === "mail"
        ? first.conversation
        : undefined;
  useEffect(() => {
    const at = open?.last?.at;
    if (open === undefined || at === undefined) return;
    for (const path of open.paths ?? [open.path]) markSeen(path, at);
  }, [open, markSeen]);
  const pick = (key: string | null, at: MailFocus | null = null) => {
    setReview(null);
    setFocus(at);
    setSelected(key);
  };
  // Every sender the reader's mail holds, for "Poke Bot: Sent, Received" as their name is typed.
  const mailboxes = useMemo(() => mailboxNames(everyConversation), [everyConversation]);
  /** Shows a search, e.g. everything one mailbox sent; on a phone the list, where the hits are, comes back. */
  const showQuery = (next: string) => {
    setQuery(next);
    setFocus(null);
    if (compact) setSelected(null);
  };

  // A line sent may answer something owed: both lists are asked again.
  const sentNow = () => {
    refresh();
    owedInbox.refresh();
  };
  const titleOf = (path: string) => everyConversation.find((each) => (each.paths ?? [each.path]).includes(path))?.title ?? path;
  const seenOf = (conversation: Conversation) => (conversation.paths ?? [conversation.path]).map((each) => seen.get(each)).find((at) => at !== undefined) ?? seen.get(SINCE);
  // "Private DM · individual only" on a position conversation: the reader's own mail with the other seat's holder.
  const openPrivate = (holder: string) => {
    const own = everyConversation.find((each) => each.place.kind === "bot" && each.place.bot === cardSlug(holder) && route.me !== undefined && each.path.endsWith(`/mail/${cardSlug(route.me)}.md`));
    if (own === undefined) return false;
    setTab("all");
    setAskFilter(null);
    pick(own.path);
    return true;
  };
  const leave = compact ? { onBack: () => pick(null) } : { onClose };
  const commentPane =
    openComment !== undefined ? (
      <CommentItem
        key={commentKey(openComment)}
        item={openComment}
        io={io}
        ask={ask}
        me={route.me}
        faceOf={faceOf}
        wide={!compact}
        onOpenNote={(path, thread) => {
          wantThreadIn(path, thread);
          onOpen(path);
        }}
        onAnswered={inbox.markAnswered}
        onChanged={inbox.take}
        {...leave}
      />
    ) : null;
  const combinedThread =
    showCombined && combined !== null ? (
      <MailThread
        key={`combined:${picked?.key ?? ""}`}
        conversation={combined}
        io={io}
        {...(route.me === undefined ? {} : { me: route.me })}
        onOpenNote={onOpen}
        onSent={sentNow}
        faceOf={faceOf}
        wide={!compact}
        {...(route.slug === undefined ? {} : { slug: route.slug })}
        combined={{ chats: shown.length, sourceTitle: titleOf, onSource: (path) => pick(path) }}
        onSender={(from) => showQuery(mailboxQuery("from", from))}
        {...leave}
      />
    ) : null;
  const reviewPane =
    review !== null && tab === "owed" ? (
      <ReviewPane
        key={review.id}
        item={review}
        ask={owedAsk}
        mine={owedInbox.state.status === "ready" ? owedInbox.state.owed.positions : []}
        wide={!compact}
        onDecided={owedInbox.refresh}
        onOpenNote={(path, at) => {
          setReview(null);
          if (everyConversation.some((each) => (each.paths ?? [each.path]).includes(path))) return pick(path);
          if (at !== null) wantThreadIn(path, at);
          onOpen(path);
        }}
        {...(compact ? { onBack: () => setReview(null) } : { onClose })}
      />
    ) : null;
  const thread = reviewPane ?? (
    open === undefined ? (commentPane ?? combinedThread) : (
      <MailThread
        key={open.path}
        conversation={open}
        io={io}
        {...(route.me === undefined ? {} : { me: route.me })}
        onOpenNote={onOpen}
        onSent={sentNow}
        faceOf={faceOf}
        focus={focus !== null && (open.paths ?? [open.path]).includes(focus.path) ? focus : null}
        wide={!compact}
        {...(route.slug === undefined ? {} : { slug: route.slug })}
        onSender={(from) => showQuery(mailboxQuery("from", from))}
        {...(seenOf(open) === undefined ? {} : { seenAt: seenOf(open) })}
        onPrivate={openPrivate}
        {...leave}
      />
    )
  );
  if (compact && thread !== null) return <View style={styles.page}>{thread}</View>;

  // Comments the words are in, above the mail lines a search found: comments are not in mail search.
  const commentHits = searching && tab !== "mail" ? commentGroups(tab === "all" ? "comments" : tab, inbox.items.filter((each) => matchesQuery(each, query))).flatMap((group) => group.entries) : [];
  const found = searching ? (
    <View>
      {commentHits.map((entry) =>
        entry.kind === "comment" ? <CommentRow key={entry.key} item={entry.item} selected={openComment !== undefined && commentKey(openComment) === entry.key} faceOf={faceOf} onPress={() => pick(entry.key)} /> : null,
      )}
      {tab === "comments" || tab === "subscribed" ? null : (
        <MailHits
          query={query}
          hits={hits}
          suggested={suggestedMailboxes(query, mailboxes, route.me)}
          conversations={everyConversation}
          me={route.me}
          faceOf={faceOf}
          focus={focus}
          onPick={(hit) => pick(hit.path, { path: hit.path, at: hit.at })}
          onQuery={showQuery}
        />
      )}
    </View>
  ) : null;

  const mailEmpty = view === "all" ? "No mail yet." : view === "waiting" ? "Nothing is waiting on an answer." : view === "bots" ? "No mail with a bot yet." : view === "areas" ? "No area mail yet." : "No note has mail yet.";
  // The tabs that list mail, and so say how the mail's own load went (Dev, 2026-12-13: the All tab said "No mail or
  // comments yet" while mail was failing to load).
  const mailInTab = tab === "all" || tab === "mail";
  const askFilterRow = mailInTab && faceView === null ? <AskFilterRow filter={askFilter} onFilter={(next) => { setAskFilter(next); pick(null); }} testID="mail-inbox-filters" /> : null;
  const empty = askFilter !== null && mailInTab ? emptyFilterWords(askFilter) : tab === "mail" ? mailEmpty : tab === "all" ? "No mail or comments yet." : tab === "comments" ? "No comments for you yet." : "No new threads on docs you follow yet.";
  // A mail ask opens its conversation here, a position review its own pane, and a comment its note at the thread.
  const openOwed = (item: OwedItem) => {
    setOwedPicked(item.id);
    if (isReviewRow(item)) {
      pick(null);
      return setReview(item);
    }
    if (item.source === "mail" && everyConversation.some((each) => (each.paths ?? [each.path]).includes(item.path))) return pick(item.path);
    wantThreadIn(item.path, item.thread);
    onOpen(item.path);
  };
  const owedList = <OwedList state={owedInbox.state} selected={owedPicked} onOpen={openOwed} onClaim={owedInbox.claim} />;
  const list = tab === "owed" && !searching ? owedList : found ?? (
    <View style={styles.list} testID="mail-list">
      {state.status === "loading" && mailInTab ? (
        <Text variant="treeMeta" style={styles.muted}>
          Gathering mail…
        </Text>
      ) : state.status === "unavailable" && mailInTab ? (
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
          {empty}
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
            <Text variant="eyebrow" style={styles.groupTitle}>
              {group.title}
            </Text>
          ) : null}
          {group.entries.map((entry) =>
            entry.kind === "mail" ? (
              <MailRow key={`${group.key}:${entry.key}`} conversation={entry.conversation} selected={open?.path === entry.conversation.path} me={route.me} faceOf={faceOf} onPress={() => pick(entry.key)} />
            ) : (
              <CommentRow key={`${group.key}:${entry.key}`} item={entry.item} selected={openComment !== undefined && commentKey(openComment) === entry.key} faceOf={faceOf} onPress={() => pick(entry.key)} />
            ),
          )}
        </View>
      ))}
      {more !== null ? (
        <Pressable onPress={more} accessibilityRole="button" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, hovered && styles.rowOn]} testID="mail-more">
          <Text variant="treeMeta" style={styles.muted}>
            {`Show ${Math.min(MAIL_ROWS, drawn.hidden)} more of ${drawn.hidden}`}
          </Text>
        </Pressable>
      ) : null}
      {state.status === "ready" && !state.complete && mailInTab ? (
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
    <View style={[styles.search, !compact && styles.searchWide]}>
      <TextInput
        value={query}
        onChangeText={(next) => {
          setQuery(next);
          setFocus(null);
        }}
        placeholder={compact ? "Search mail and comments" : "Search mail and comments, or from:name"}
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
    <InboxTabs
      tab={tab}
      comments={inbox.served}
      owed={owedInbox.state.status === "ready" ? owedCount(owedInbox.state.owed) : null}
      unread={unreadCount(inbox.items)}
      onTab={(next) => {
        setTab(next);
        setView("all");
        setFacet(null);
        setQuery("");
        pick(null);
      }}
    />
  );
  // Today's views, as pills under Mail only: never two rows of tabs.
  const pills =
    tab === "mail" ? (
      <MailPills
        view={view}
        owed={owed}
        onView={(next) => {
          setView(next);
          setFacet(null);
          setQuery("");
          pick(null);
        }}
      />
    ) : null;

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
          <PageTitle compact>Agent Mail</PageTitle>
          {close}
        </View>
        <View style={styles.viewsPhone}>{views}</View>
        {pills}
        {askFilterRow}
        {search}
        {faceRow}
        <ScrollView onScroll={onListScroll} scrollEventThrottle={200} contentContainerStyle={styles.phoneListEnd}>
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
          <PageTitle>Agent Mail</PageTitle>
          {views}
        </View>
        {pills}
        {askFilterRow}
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

/** Letters typed before Agent Mail searches, and how long after the last one it asks. */
const SEARCH_MIN = 2;
const SEARCH_WAIT_MS = 250;
