/** Search and New message, in the list's place: a field and what it finds. */

import { Fragment, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { useFieldEdge } from "../../../design/fieldEdge";
import { useFieldFont } from "../../../design/fieldFont";
import { areasType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import type { ChatRow, MailApi, MailParty, PeopleMap, SearchHit, SearchPage } from "../data/types";
import { canBeWritten, namesOf, peopleKnown } from "../data/names";
import { everyone } from "../data/ahead";
import { join, marked, rowTime } from "../data/words";
import { Loading } from "../../../design/components/Loading";
import { BackKey, Bar, DidNotLoad, Head, listInset } from "./Bits";
import { ChatFace, TexFace } from "./Faces";
import { useMailLook } from "./look";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import { ChatLine, nearEnd } from "./MailList";
import { PartyRow } from "./PartyRow";

/** How long after the last key a search is asked. */
export const SEARCH_WAIT_MS = 150;

export function FindList({
  mode,
  q,
  onQ,
  api,
  held,
  recent,
  people,
  now,
  sides,
  onClose,
  onTex,
  onGroup,
  yours,
  onPerson,
  onHit,
  onChat,
}: {
  mode: "find" | "new";
  /** The words typed, which the page's address carries for a search. */
  q: string;
  onQ: (q: string) => void;
  api: MailApi;
  /** What the page finds itself, drawn until the server has answered; null for nothing (`data/foundHeld.ts`). */
  held: (q: string) => SearchPage | null;
  /** The newest chats, before anything is typed. */
  recent: readonly ChatRow[];
  people: PeopleMap;
  now: number;
  /** The two sides of a hit's chat, without the reader. */
  sides: (chat: string, people: PeopleMap) => MailParty[];
  onClose: () => void;
  /** Tex leads the names; null where there is no Tex. */
  onTex: (() => void) | null;
  /** Opens New group; null where the reader can start none. */
  onGroup: (() => void) | null;
  /** The ids of the reader's own people, who lead in New message. */
  yours: ReadonlySet<string>;
  onPerson: (party: MailParty) => void;
  onHit: (hit: SearchHit, with_: MailParty[]) => void;
  onChat: (row: ChatRow) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const shell = usePhoneShell() !== null;
  const fieldFont = useFieldFont(areasType.value);
  const [answer, setAnswer] = useState<{ q: string; page: SearchPage } | null>(() => (mode === "new" ? everyone.held(api) : null));
  const { edge, marks } = useFieldEdge();
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const loadingMore = useRef(false);
  const words = q.trim();
  const asks = mode === "new" || words.length >= 2;
  useEffect(() => {
    if (!asks) return;
    let live = true;
    const timer = setTimeout(
      () =>
        void api.search(words).then(
          (page) => {
            if (!live) return;
            setAnswer({ q: words, page });
            if (words === "") everyone.keep(api, page);
            setFailed(false);
          },
          () => live && setFailed(true),
        ),
      words === "" ? 0 : SEARCH_WAIT_MS,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, words, asks, again]);
  const more = () => {
    if (answer === null || answer.page.next === null || loadingMore.current) return;
    loadingMore.current = true;
    const { q: of, page: had } = answer;
    void api
      .search(of, had.next)
      .then((page) => setAnswer((was) => (was?.q !== of ? was : { q: of, page: { ...page, found: had.found, hits: join(had.hits, page.hits, (each) => each.message), people: { ...had.people, ...page.people } } })))
      .catch(() => {})
      .finally(() => {
        loadingMore.current = false;
      });
  };
  const settled = answer !== null && answer.q === words;
  const early = settled || words === "" ? null : held(words);
  const shown = early ?? answer?.page;
  const all = { ...people, ...shown?.people };
  const found = (shown?.found ?? []).filter(canBeWritten);
  const mine = mode === "new" ? found.filter((each) => yours.has(each.id)) : [];
  const rest = found.filter((each) => !mine.includes(each));
  const hits = mode === "find" ? (shown?.hits ?? []) : [];
  const tex = onTex !== null && "tex".includes(words.toLowerCase());
  return (
    <View style={[styles.column, look.compact && styles.columnTouch, shell && styles.columnShell]} testID={`agent-mail-${mode}`}>
      <Bar>
        <BackKey to="the chats" onPress={onClose} testID="agent-mail-find-close" />
        <Text role="heading" aria-level={2} style={[styles.title, { fontSize: look.row }]}>
          {mode === "new" ? "New message" : "Search"}
        </Text>
      </Bar>
      <View style={[styles.field, look.compact && styles.fieldTouch, edge]}>
        {mode === "find" ? <Icon name="search" size={16} /> : <Text style={[styles.muted, { fontSize: look.row }]}>To</Text>}
        <TextInput
          {...marks}
          value={q}
          onChangeText={onQ}
          // The field keeps its keys from the page, so the page's own Escape never hears this one.
          onKeyPress={(event) => event.nativeEvent.key === "Escape" && onClose()}
          autoFocus
          autoCorrect={false}
          accessibilityLabel={mode === "new" ? "Who is it for?" : "Search Agent Mail"}
          placeholder={mode === "new" ? "Name or position" : "People and mail"}
          placeholderTextColor={colors.muted}
          style={[styles.input, fieldFont]}
          testID="agent-mail-q"
        />
      </View>
      <ScrollView style={styles.grow} contentContainerStyle={styles.rows} keyboardShouldPersistTaps="handled" scrollEventThrottle={64} onScroll={(event) => nearEnd(event.nativeEvent) && more()}>
        {!asks ? (
          <>
            {recent.length > 0 ? <Head words="Recent" first inset={space.x2} /> : null}
            {recent.map((row) => (
              <ChatLine key={row.chat} row={row} people={people} known={peopleKnown()} seat={false} on={false} onChat={onChat} />
            ))}
          </>
        ) : failed ? (
          <DidNotLoad what="That search" retry={() => setAgain((n) => n + 1)} />
        ) : (
          <>
            {mode === "find" && (tex || found.length > 0) ? <Head words="People and bots" first inset={space.x2} /> : null}
            {tex ? (
              <PressRow accessibilityLabel="Tex" onPress={onTex!} radius={radii.card} style={[styles.row, look.compact && styles.rowTouch]} hoverStyle={styles.hover} testID="agent-mail-to-tex">
                <TexFace size={look.face} />
                <Text style={[styles.ink, { fontSize: look.row }]}>Tex</Text>
              </PressRow>
            ) : null}
            {onGroup !== null && mode === "new" && words === "" ? (
              <PressRow accessibilityLabel="New group" onPress={onGroup} radius={radii.card} style={[styles.row, look.compact && styles.rowTouch]} hoverStyle={styles.hover} testID="agent-mail-new-group-key">
                <View style={[styles.icon, { width: look.face }]}><Icon name="people" size={look.icon} color={colors.text} /></View>
                <Text style={[styles.ink, { fontSize: look.row }]}>New group</Text>
              </PressRow>
            ) : null}
            {mine.length > 0 ? <Head words="Your people" inset={space.x2} /> : null}
            {[mine, rest].map((parties, index) => (
              <Fragment key={index}>
                {index === 1 && mine.length > 0 && rest.length > 0 ? <Head words="Everyone else" inset={space.x2} /> : null}
                {parties.map((party) => <PartyRow key={party.id} party={party} onPress={() => onPerson(party)} testID={`agent-mail-to-${party.id}`} />)}
              </Fragment>
            ))}
            {hits.length > 0 ? <Head words="In Inbox and Team" first={found.length === 0} inset={space.x2} /> : null}
            {hits.map((hit) => {
              const parties = hit.with ?? sides(hit.chat, all);
              return <HitLine key={`${hit.message}:${hit.thread}`} hit={hit} q={words} parties={parties} now={now} onPress={() => onHit(hit, parties)} />;
            })}
            {settled && found.length + hits.length === 0 && !tex ? <Head words={mode === "new" ? `Nobody called “${words}”` : `Nothing holds “${words}”`} first inset={space.x2} /> : null}
            {answer === null || early !== null ? <Loading style={listInset} words="Looking" /> : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function HitLine({ hit, q, parties, now, onPress }: { hit: SearchHit; q: string; parties: MailParty[]; now: number; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const names = namesOf(parties, hit.title ?? null);
  // The match can be in the topic alone, and then the topic is the line that shows it.
  const said = marked(hit.snippet, q);
  const topic = marked(hit.topic, q);
  const words = said.hit === "" && topic.hit !== "" ? topic : said;
  return (
    <PressRow accessibilityLabel={`${names}, ${hit.topic}. ${hit.snippet}`} onPress={onPress} radius={radii.card} style={[styles.row, styles.hit, look.compact && styles.rowTouch, look.compact && styles.hitTouch]} hoverStyle={styles.hover} testID={`agent-mail-hit-${hit.message}`}>
      <ChatFace parties={parties} size={look.compact ? 40 : 32} ground={look.compact ? colors.noteSheet : colors.chromeSurface} />
      <View style={styles.words}>
        <View style={styles.line}>
          <Text numberOfLines={1} style={[styles.ink, styles.shrink, { fontSize: look.row, lineHeight: 20 }]}>{names}</Text>
          <View style={styles.grow} />
          <Text numberOfLines={1} style={[styles.muted, styles.whole, { fontSize: look.meta }]}>{rowTime(hit.at, now)}</Text>
        </View>
        <Text numberOfLines={1} style={[styles.muted, { fontSize: look.sub, lineHeight: 20 }]}>
          {words.before}
          <Text style={[styles.mark, { fontSize: look.sub }]}>{words.hit}</Text>
          {words.after}
        </Text>
      </View>
    </PressRow>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { flex: 1, minHeight: 0, backgroundColor: colors.chromeSurface },
    columnTouch: { backgroundColor: colors.noteSheet },
    // In the phone's three tabs every page that is not a note is on the ground.
    columnShell: { backgroundColor: colors.ground },
    grow: { flex: 1 },
    shrink: { flexShrink: 1 },
    whole: { flexShrink: 0 },
    title: { color: colors.text, fontWeight: "600", paddingLeft: space.x1 },
    field: { flexDirection: "row", alignItems: "center", gap: space.x2, height: 36, flexShrink: 0, marginHorizontal: space.x3, marginBottom: space.x2, paddingLeft: space.x3, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.card, backgroundColor: colors.surface },
    fieldTouch: { height: 44 },
    input: { flex: 1, height: "100%", minWidth: 0, fontSize: areasType.value, color: colors.text, outlineStyle: "none" } as never,
    rows: { paddingHorizontal: space.x2, paddingBottom: space.x3 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, height: 36, paddingHorizontal: space.x2, borderRadius: radii.control },
    rowTouch: { height: 48, gap: space.x3, borderRadius: radii.card },
    // Mail that was found says two lines: whose it is, and the words.
    hit: { height: 52 },
    hitTouch: { height: 60 },
    icon: { alignItems: "center" },
    line: { flexDirection: "row", alignItems: "baseline", gap: 6 },
    hover: { backgroundColor: colors.rowSelected },
    words: { flex: 1, minWidth: 0 },
    ink: { color: colors.text },
    muted: { color: colors.muted },
    mark: { color: colors.text, backgroundColor: colors.markWash },
  });
