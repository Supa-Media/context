/**
 * A position review, opened from Agent Mail's Owed tab (SUPA-236; the brief's mock under "Mocks"): the reading pane on
 * a wide page, the whole screen on a phone. The head says what is being reviewed, and a link opens the note or thread
 * under review (when the reader can open it); then who it waits on now (after a
 * handover, a vacancy or an escalation, the position that works it today), the current revision, separate holds and
 * who signed; then the decision: Approve revision N, Request changes, Decline, cast as the reader's position. Replying
 * "approved" in a thread casts nothing, and the pane says so. The model and its words are `reviewPane.ts`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { Icon } from "../../design/components/Icon";
import { Button, ButtonGroupContext } from "../../design/components/Button";
import { StatusWords } from "../../design/components/StatusWords";
import { pointerType, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { MAIL_BAR } from "./MailThread";
import { owedTitle, type OwedItem } from "./owedInbox";
import type { OwedAsk } from "./useOwed";
import {
  aboutWords,
  actingSeat,
  refusedWords,
  reviewFacts,
  reviewFrom,
  reviewState,
  reviewVote,
  seatWords,
  signerWords,
  votedWords,
  type ReviewOutcome,
  type ReviewView,
} from "./reviewPane";

type Read = { status: "reading" } | { status: "gone" } | { status: "ready"; view: ReviewView };

// On a phone the three choices stack, each the full width and touch-sized.
const PHONE_BUTTONS = { size: "lg", fill: "column" } as const;

const keyOf = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function ReviewPane({
  item,
  ask,
  mine,
  wide,
  onDecided,
  onOpenNote,
  onClose,
  onBack,
}: {
  item: OwedItem;
  ask: OwedAsk | null;
  /** The positions the reader holds, from the Owed answer. */
  mine: readonly string[];
  wide: boolean;
  onDecided: () => void;
  /** Opens the reviewed note, at its thread when the review names one. */
  onOpenNote?: (path: string, thread: string | null) => void;
  onClose?: () => void;
  onBack?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [read, setRead] = useState<Read>({ status: "reading" });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ words: string; problem: boolean } | null>(null);
  // One key per decision the reader starts, so a retry after a dropped answer never votes twice.
  const pending = useRef<{ outcome: ReviewOutcome; revision: number; key: string } | null>(null);
  const load = useCallback(async (): Promise<ReviewView | null> => {
    if (ask === null) return null;
    try {
      return reviewFrom(await ask({ action: "read", id: item.path }));
    } catch {
      return null;
    }
  }, [ask, item.path]);
  useEffect(() => {
    let live = true;
    setRead({ status: "reading" });
    setSaid(null);
    void load().then((view) => live && setRead(view === null ? { status: "gone" } : { status: "ready", view }));
    return () => {
      live = false;
    };
  }, [load]);

  const view = read.status === "ready" ? read.view : null;
  const as = view === null ? null : actingSeat(view, item, mine);
  const decide = async (outcome: ReviewOutcome) => {
    if (view === null || as === null || ask === null) return;
    const same = pending.current?.outcome === outcome && pending.current.revision === view.revision;
    const key = same ? pending.current!.key : keyOf();
    pending.current = { outcome, revision: view.revision, key };
    setBusy(true);
    setSaid(null);
    try {
      await ask(reviewVote(view, as, outcome, key));
      pending.current = null;
      const after = await load();
      if (after !== null) setRead({ status: "ready", view: after });
      setSaid({ words: votedWords(outcome, view, as), problem: false });
      onDecided();
    } catch {
      const after = await load();
      setRead(after === null ? { status: "gone" } : { status: "ready", view: after });
      setSaid({ words: refusedWords(view, after, as), problem: true });
    } finally {
      setBusy(false);
    }
  };

  const title = view?.topic ?? item.topic ?? "Review";
  const where = `Review for ${item.position === null ? "your position" : seatWords(item.position.id)}`;
  const close =
    onClose !== undefined ? (
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close Agent Mail" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.quiet, hovered && styles.hover]} testID="mail-close">
        <Text variant="treeMeta" style={styles.quietWord}>
          Close
        </Text>
      </Pressable>
    ) : null;
  const head = wide ? (
    <View style={styles.head}>
      <View style={styles.grow}>
        <Text variant="tree" style={styles.title} numberOfLines={1} role="heading" aria-level={1}>
          {title}
        </Text>
        <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
          {where}
        </Text>
      </View>
      {close}
    </View>
  ) : (
    <View style={styles.phoneHead}>
      {onBack !== undefined ? (
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to Owed" style={styles.back} testID="mail-back">
          <Icon name="chevronLeft" size={20} color={colors.accent} />
          <Text style={styles.backWord}>Owed</Text>
        </Pressable>
      ) : null}
      <Text style={styles.phoneTitle} numberOfLines={2} role="heading" aria-level={1}>
        {title}
      </Text>
      <Text variant="treeMeta" style={[styles.muted, styles.phoneMeta]} numberOfLines={1}>
        {where}
      </Text>
    </View>
  );

  let body;
  if (read.status === "reading") {
    body = (
      <Text variant="treeMeta" style={styles.muted}>
        Reading the review…
      </Text>
    );
  } else if (view === null) {
    body = (
      <Text variant="treeMeta" style={styles.muted} testID="review-gone">
        This review can't be opened here. It may have moved to another position, or been decided.
      </Text>
    );
  } else {
    const state = reviewState(view);
    const open = view.status === "pending";
    const about = aboutWords(view, (path) => owedTitle({ path }));
    const note = view.note;
    body = (
      <>
        <View style={styles.section} testID="review-about">
          <Text variant="eyebrow" style={styles.muted}>
            {`Under review · revision ${view.revision}`}
          </Text>
          {about !== null && note !== null && onOpenNote !== undefined ? (
            <Pressable
              onPress={() => onOpenNote(note, view.thread)}
              accessibilityRole="link"
              accessibilityLabel={about}
              style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.link, !wide && styles.linkPhone, hovered && styles.hover]}
              testID="review-open-thread"
            >
              <Icon name="chevronRight" size={16} color={colors.noteLink} />
              <Text variant="tree" style={styles.linkWord} numberOfLines={2}>
                {about}
              </Text>
            </Pressable>
          ) : (
            <Text variant="treeMeta" style={styles.muted}>
              The request names no note you can open. Ask the requester for the link before you decide.
            </Text>
          )}
        </View>
        <View style={styles.section}>
          <StatusWords tone={state.tone} testID="review-state">
            {state.words}
          </StatusWords>
          {reviewFacts(view).map((line) => (
            <Text key={line} variant="treeMeta" style={styles.fact}>
              {line}
            </Text>
          ))}
        </View>
        {view.signers.length > 0 ? (
          <View style={styles.section}>
            <Text variant="eyebrow" style={styles.muted}>
              Signed
            </Text>
            {view.signers.map((line, index) => (
              <Text key={`${index}:${line}`} variant="treeMeta" style={styles.fact}>
                {signerWords(line)}
              </Text>
            ))}
          </View>
        ) : null}
        {open && as !== null ? (
          <View style={styles.section} testID="review-decide">
            <Text variant="eyebrow" style={styles.muted}>
              {`Decide as ${seatWords(as)}`}
            </Text>
            <ButtonGroupContext.Provider value={wide ? null : PHONE_BUTTONS}>
              <View style={[styles.actions, !wide && styles.actionsPhone]}>
                <Button label={`Approve revision ${view.revision}`} kind="primary" disabled={busy} onPress={() => void decide("approve")} testID="review-approve" />
                <Button label="Request changes" disabled={busy} onPress={() => void decide("changes")} testID="review-changes" />
                <Button label="Decline" kind="quiet" disabled={busy} onPress={() => void decide("decline")} testID="review-decline" />
              </View>
            </ButtonGroupContext.Provider>
            <Text variant="treeMeta" style={styles.muted}>
              {"Only these buttons decide. A reply that says “approved” is a reply, not a\u00a0vote."}
            </Text>
          </View>
        ) : open ? (
          <Text variant="treeMeta" style={styles.muted} testID="review-not-yours">
            None of your positions decides this review now.
          </Text>
        ) : null}
        {said !== null ? (
          <Text variant="treeMeta" style={said.problem ? styles.problem : styles.fact} role={said.problem ? "alert" : "status"} testID="review-result">
            {said.words}
          </Text>
        ) : null}
      </>
    );
  }
  return (
    <View style={styles.pane} testID="review-pane">
      {head}
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.body, !wide && styles.bodyPhone]}>
        {body}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { flex: 1, minHeight: 0, minWidth: 0, backgroundColor: colors.noteSheet },
    head: { height: MAIL_BAR, flexDirection: "row", alignItems: "center", gap: space.x3, paddingHorizontal: space.x4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    title: { fontWeight: "600", fontSize: touchType.lede, flexShrink: 1 },
    hover: { backgroundColor: colors.chrome },
    muted: { color: colors.muted },
    fact: { color: colors.text2 },
    quiet: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: space.x1, paddingHorizontal: space.x2, borderRadius: radii.control },
    quietWord: { color: colors.text2 },
    phoneHead: { paddingHorizontal: space.x4, paddingTop: space.x2, gap: space.x1 },
    back: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44, alignSelf: "flex-start" },
    backWord: { color: colors.noteLink, fontSize: touchType.ui },
    phoneTitle: { fontSize: touchType.h3, fontWeight: "700", color: colors.text },
    phoneMeta: { fontSize: pointerType.ui },
    scroll: { flex: 1 },
    body: { padding: space.x4, gap: space.x4, maxWidth: 640 },
    bodyPhone: { paddingTop: space.x3 },
    section: { gap: space.x1 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, marginVertical: space.x1 },
    // On a phone the three choices stack, full width, so none wraps alone onto a row of its own.
    actionsPhone: { flexDirection: "column", alignItems: "stretch" },
    link: { flexDirection: "row", alignItems: "center", gap: space.x1, alignSelf: "flex-start", maxWidth: "100%", paddingVertical: space.x1, paddingRight: space.x2, borderRadius: radii.control },
    linkPhone: { minHeight: 44 },
    linkWord: { color: colors.noteLink, flexShrink: 1 },
    problem: { color: colors.critText },
  });
