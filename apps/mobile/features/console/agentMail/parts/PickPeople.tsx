/** Picking people and bots into a group: a search, and everyone it finds as a box to tick. */

import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { Loading } from "../../../design/components/Loading";
import { Text } from "../../../design/components/Text";
import { useFieldEdge } from "../../../design/fieldEdge";
import { useFieldFont } from "../../../design/fieldFont";
import { areasType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { everyone } from "../data/ahead";
import { GROUP_MOST, pickable } from "../data/groups";
import type { MailApi, MailParty } from "../data/types";
import { DidNotLoad, Head, listInset } from "./Bits";
import { SEARCH_WAIT_MS } from "./FindList";
import { useMailLook } from "./look";
import { PartyRow } from "./PartyRow";

export function PickPeople({ api, me, yours, inIt, picked, onPicked, most, onEscape, focus = false }: {
  api: MailApi;
  me: string;
  /** The ids of the reader's own people, who lead. */
  yours: ReadonlySet<string>;
  /** Already in the group, so not listed. */
  inIt: readonly MailParty[];
  picked: readonly MailParty[];
  onPicked: (picked: MailParty[]) => void;
  /** No more than this can be ticked. */
  most: number;
  onEscape: () => void;
  focus?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const fieldFont = useFieldFont(areasType.value);
  const { edge, marks } = useFieldEdge();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; found: readonly MailParty[] } | null>(() => {
    const held = everyone.held(api);
    return held === null ? null : { q: held.q, found: held.page.found };
  });
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const words = q.trim();
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        void api.search(words).then(
          (page) => {
            if (!live) return;
            if (words === "") everyone.keep(api, page);
            setFound({ q: words, found: page.found });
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
  }, [api, words, again]);

  const lists = pickable({ found: found?.found ?? [], words, yours, inIt, me });
  const none = lists.yours.length + lists.others.length === 0;
  const on = (party: MailParty) => picked.some((each) => each.id === party.id);
  const full = picked.length >= most;
  const rows = (parties: readonly MailParty[]) =>
    parties.map((party) => (
      <PartyRow
        key={party.id}
        party={party}
        picked={on(party)}
        disabled={full && !on(party)}
        onPress={() => (on(party) ? onPicked(picked.filter((each) => each.id !== party.id)) : onPicked([...picked, party]))}
        testID={`agent-mail-pick-${party.id}`}
      />
    ));
  return (
    <>
      <View style={[styles.field, look.compact && styles.fieldTouch, edge]}>
        <Icon name="search" size={16} color={colors.muted} />
        <TextInput
          {...marks}
          value={q}
          onChangeText={setQ}
          onKeyPress={(event) => event.nativeEvent.key === "Escape" && (q === "" ? onEscape() : setQ(""))}
          autoFocus={focus}
          autoCorrect={false}
          accessibilityLabel="Who is in it"
          placeholder="People and bots"
          placeholderTextColor={colors.muted}
          style={[styles.input, fieldFont]}
          testID="agent-mail-pick-q"
        />
      </View>
      {full ? <Text role="status" style={[styles.full, { fontSize: look.meta }]} testID="agent-mail-group-full">{`That’s ${GROUP_MOST}, the most a group holds.`}</Text> : null}
      <ScrollView style={styles.grow} contentContainerStyle={styles.rows} keyboardShouldPersistTaps="handled">
        {failed ? (
          <DidNotLoad what="That list" retry={() => setAgain((n) => n + 1)} />
        ) : found === null ? (
          <Loading style={listInset} words="Looking" />
        ) : none && found.q === words ? (
          <Text style={[styles.none, { fontSize: look.sub }]}>{words === "" ? "Everyone is in it already." : `Nobody called “${words}”`}</Text>
        ) : (
          <>
            {lists.yours.length > 0 ? <Head words="Your people" first inset={space.x2} /> : null}
            {rows(lists.yours)}
            {lists.yours.length > 0 && lists.others.length > 0 ? <Head words="Everyone else" inset={space.x2} /> : null}
            {rows(lists.others)}
          </>
        )}
      </ScrollView>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    grow: { flex: 1 },
    field: { flexDirection: "row", alignItems: "center", gap: space.x2, height: 36, flexShrink: 0, marginHorizontal: space.x3, marginBottom: space.x3, paddingLeft: space.x3, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.card, backgroundColor: colors.surface },
    fieldTouch: { height: 44 },
    input: { flex: 1, height: "100%", minWidth: 0, fontSize: areasType.value, color: colors.text, outlineStyle: "none" } as never,
    rows: { paddingHorizontal: space.x2, paddingBottom: space.x4 },
    full: { color: colors.muted, marginHorizontal: space.x4, marginBottom: space.x2 },
    none: { color: colors.muted, paddingHorizontal: space.x2 },
  });
