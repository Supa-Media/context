/**
 * Handing a topic to somebody else, from its ••• (Dev, 2026-12-24, board 13): a search, one person or bot of a short
 * list, what it means, and the button that does it.
 */

import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Loading } from "../../../../design/components/Loading";
import { Popover } from "../../../../design/components/Popover";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { everyone } from "../data/ahead";
import { canBeWritten, shownName } from "../data/names";
import type { MailApi, MailParty } from "../data/types";
import { DidNotLoad, listInset } from "./Bits";
import { SEARCH_WAIT_MS } from "./FindList";
import { useMailLook } from "./look";
import { PartyRow } from "./PartyRow";

const WIDTH = 300;

/** Who it can go to: anybody a message can, but the reader and whoever is in it. The reader's own people lead. */
export function takers(found: readonly MailParty[], { me, inIt, yours }: { me: string; inIt: readonly MailParty[]; yours: ReadonlySet<string> }): MailParty[] {
  const there = new Set([me, ...inIt.map((each) => each.id)]);
  const mine = `@${me.replace(/^@/, "")}`;
  const can = found.filter((each) => canBeWritten(each) && each.name !== mine && !there.has(each.id));
  return [...can.filter((each) => yours.has(each.id)), ...can.filter((each) => !yours.has(each.id))];
}

/** What handing over came to. `kept`: they have it, and this one is still open, in words. */
export type HandedOver = { problem: string } | { kept: string } | null;

export function HandOver({ api, me, inIt, yours, anchor, onHand, onLate, onDismiss }: {
  api: MailApi;
  me: string;
  /** Who the topic is with already. */
  inIt: readonly MailParty[];
  /** The ids of the reader's own people. */
  yours: ReadonlySet<string>;
  anchor: Anchor;
  onHand: (to: MailParty) => Promise<HandedOver>;
  /** Says what came of it where this was closed before the answer. */
  onLate: (words: string) => void;
  onDismiss: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [q, setQ] = useState("");
  const words = q.trim();
  const [answer, setAnswer] = useState<{ q: string; found: readonly MailParty[] } | null>(() => {
    const held = everyone.held(api);
    return held === null ? null : { q: held.q, found: held.page.found };
  });
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [to, setTo] = useState<MailParty | null>(null);
  const [going, setGoing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** It went, with something to know about it: there is nothing left to press but OK. */
  const [kept, setKept] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  useEffect(() => {
    let mine = true;
    const read = () =>
      void api.search(words).then(
        (page) => {
          if (!mine) return;
          if (words === "") everyone.keep(api, page);
          setAnswer({ q: words, found: page.found });
          setFailed(false);
        },
        () => mine && setFailed(true),
      );
    const timer = setTimeout(read, words === "" ? 0 : SEARCH_WAIT_MS);
    return () => {
      mine = false;
      clearTimeout(timer);
    };
  }, [api, words, again]);

  const rows = takers(answer?.found ?? [], { me, inIt, yours });
  // Never hands it to somebody a new search has taken out of sight.
  const picked = to !== null && rows.some((each) => each.id === to.id) ? to : null;
  const hand = async () => {
    if (picked === null || going) return;
    setGoing(true);
    setProblem(null);
    const came = await onHand(picked);
    if (!live.current) return void (came !== null && onLate("kept" in came ? came.kept : came.problem));
    setGoing(false);
    if (came === null) onDismiss();
    else if ("kept" in came) setKept(came.kept);
    else setProblem(came.problem);
  };
  const list = useRef<View>(null);
  useEffect(() => {
    // The arrows can choose one below the fold.
    (list.current as unknown as Partial<HTMLElement> | null)?.querySelector?.('[aria-checked="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [picked?.id]);
  /** The arrows move the choice from the search field. Return makes the first one, then hands it over. */
  const step = (by: number) => {
    if (rows.length === 0 || going) return;
    const at = rows.findIndex((each) => each.id === picked?.id);
    setProblem(null);
    setTo(rows[at === -1 ? (by > 0 ? 0 : rows.length - 1) : (at + by + rows.length) % rows.length]!);
  };
  return (
    <Popover
      name="Hand to someone"
      anchor={{ x: anchor.x, y: anchor.y, bottom: anchor.y + (anchor.height ?? 0), button: { x: anchor.x, y: anchor.y, width: anchor.width ?? 0, height: anchor.height ?? 0 } }}
      width={WIDTH}
      maxHeight={420}
      onDismiss={onDismiss}
      testID="agent-mail-hand"
      head={
        kept !== null ? null : <TextField
          label="Hand to someone"
          labelHidden
          size="md"
          leading={<Icon name="search" size={16} />}
          value={q}
          onChangeText={setQ}
          onKeyPress={(event) => {
            const { key, repeat, isComposing } = event.nativeEvent as { key: string; repeat?: boolean; isComposing?: boolean };
            // Return and the arrows are the keyboard's own while a word is being composed.
            if (isComposing === true) return;
            if (key === "Escape") return onDismiss();
            if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Enter") return;
            // The field would let go of the keyboard after Return, and the next one would do nothing.
            (event as unknown as { preventDefault?: () => void }).preventDefault?.();
            if (key === "Enter") {
              // Held down, or over a list the search has not caught up with, it could hand this to the wrong one.
              if (repeat === true || answer?.q !== words) return;
              return picked === null ? step(1) : void hand();
            }
            step(key === "ArrowDown" ? 1 : -1);
          }}
          autoFocus
          autoCorrect={false}
          placeholder="Search people and bots"
          containerStyle={styles.field}
          testID="agent-mail-hand-q"
        />
      }
      foot={
        kept !== null ? (
          <View style={styles.foot}>
            <Text role="status" style={[styles.says, { fontSize: look.meta }]}>{kept}</Text>
            <Button kind="primary" size="sm" label="OK" onPress={onDismiss} style={ACT} testID="agent-mail-hand-ok" />
          </View>
        ) : <View style={styles.foot}>
          {problem !== null ? (
            <Text variant="error" role="alert" style={{ fontSize: look.meta }} testID="agent-mail-hand-problem">{problem}</Text>
          ) : picked === null ? null : (
            <Text role="status" style={[styles.says, { fontSize: look.meta }]}>{`${shownName(picked)} gets the whole topic and answers from here. You can still read it.`}</Text>
          )}
          <Button kind="primary" size="sm" label={going ? "Handing over" : "Hand over"} disabled={picked === null || going} onPress={() => void hand()} style={ACT} testID="agent-mail-hand-do" />
        </View>
      }
    >
      {kept !== null ? null : <View ref={list} role="radiogroup" aria-label="People and bots" style={styles.rows}>
        {failed ? (
          <DidNotLoad what="That list" retry={() => setAgain((n) => n + 1)} />
        ) : answer === null ? (
          <Loading style={listInset} words="Looking" />
        ) : rows.length === 0 && answer.q === words ? (
          <Text style={[styles.none, { fontSize: look.sub }]}>{words === "" ? "Nobody else to hand it to." : `Nobody called “${words}”`}</Text>
        ) : (
          rows.map((party) => <PartyRow key={party.id} party={party} chosen={picked?.id === party.id} disabled={going} onPress={() => (setProblem(null), setTo(party))} testID={`agent-mail-hand-${party.id}`} />)
        )}
      </View>}
    </Popover>
  );
}

const ACT = { alignSelf: "flex-end" } as const;
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    field: { margin: space.x2, marginBottom: space.x1 },
    rows: { paddingHorizontal: space.x1, paddingBottom: space.x1 },
    none: { color: colors.muted, padding: space.x2 },
    // A line, because the list goes on under it.
    foot: { padding: space.x2, gap: space.x2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    says: { color: colors.muted, lineHeight: 18 },
  });
