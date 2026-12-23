/**
 * "<Area> seat": the pop-up "Edit seat…" opens on an area. It edits the seat's
 * lines in its `about.md` (owner, delegate, modes, metrics, approvals) and the
 * how-to-reach cards of the owner and the delegate, and saves both in one go.
 * Credentials are never typed here: an agent's card names a vault item, and
 * the form has no field for a secret.
 */

import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { OwnerSearch } from "../../owners";
import { Chip, ReachFields } from "./ReachFields";
import { SeatAgentPicker, SeatKindPicker, SeatPersonPicker, ownerKindOf, type OwnerKind } from "./SeatOwnerPicker";
import { MODES, MODE_TIPS, NO_OTHER_BOT, actingLabel, assistantOf, type Card, type Mode, type Seat, type SeatEdit } from "./seat";

export interface SeatDialogProps {
  seat: Seat;
  /** The holder's card for the current owner / delegate, looked up by the parent; called again when the owner field changes. */
  cardFor: (holder: string, kind: Card["kind"]) => Card;
  /** Whether an owner word is an agent (decides which card fields to show). */
  isAgent: (owner: string) => boolean;
  /** The workspace's people, searched as typed (`SeatOwnerPicker.tsx`). */
  people: OwnerSearch;
  /** The workspace's agents (`agents:`): an agent owner, or a person's agent. */
  agents: readonly string[];
  label: (owner: string) => string;
  /** false: everything read-only, no Save. */
  canEdit: boolean;
  /** Resolves a problem sentence, or null when saved. */
  onSave: (edit: SeatEdit, cards: readonly Card[]) => Promise<string | null>;
  onClose: () => void;
  /** "metric" opens with an empty metric row ready, as "Add a metric…" in the seat menu asks. */
  start?: "metric";
}

interface MetricRow {
  readonly id: number;
  readonly name: string;
  readonly target: string;
}

interface ApprovalRow {
  readonly id: number;
  readonly text: string;
}

interface DocumentLike {
  addEventListener(type: "keydown", listener: (event: { key: string }) => void): void;
  removeEventListener(type: "keydown", listener: (event: { key: string }) => void): void;
}

export function SeatDialog({ seat, cardFor, isAgent, people, agents, label, canEdit, onSave, onClose, start }: SeatDialogProps) {
  const styles = useThemedStyles(makeStyles);
  const ids = useRef(0);
  const nextId = () => {
    ids.current += 1;
    return ids.current;
  };

  const kindOf = (word: string): Card["kind"] => (isAgent(word) ? "agent" : "person");
  const ownerCardFor = (word: string): Card | null => {
    const holder = word.trim();
    return holder === "" ? null : cardFor(holder, kindOf(holder));
  };
  const delegateCardFor = (word: string): Card | null => {
    const holder = word.trim();
    return holder === "" ? null : cardFor(holder, "agent");
  };

  // The owner field holds the seat's own owner, so an inherited one is shown as
  // a hint and saving without touching it leaves the inheritance as it was.
  const [owner, setOwner] = useState(seat.ownOwner ?? "");
  const [ownerCard, setOwnerCard] = useState<Card | null>(() => ownerCardFor(seat.ownOwner ?? ""));
  const [delegate, setDelegate] = useState(seat.delegate ?? "");
  const [delegateCard, setDelegateCard] = useState<Card | null>(() => delegateCardFor(seat.delegate ?? ""));
  const [kind, setKind] = useState<OwnerKind>(() => ownerKindOf(seat.ownOwner ?? "", isAgent));
  const [modes, setModes] = useState<readonly Mode[]>(seat.modes);
  const [metrics, setMetrics] = useState<readonly MetricRow[]>(() => [
    ...seat.metrics.map((metric) => ({ id: nextId(), name: metric.name, target: metric.target ?? "" })),
    // One metric per area (the owner, 2026-11-24): "Add a metric…" opens an empty row only when there is none.
    ...(start === "metric" && canEdit && seat.metrics.length === 0 ? [{ id: nextId(), name: "", target: "" }] : []),
  ]);
  const [approvals, setApprovals] = useState<readonly ApprovalRow[]>(() =>
    seat.approvals.map((text) => ({ id: nextId(), text })),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const doc = (globalThis as unknown as { document?: DocumentLike }).document;
    if (doc === undefined) return;
    const onKey = (event: { key: string }) => {
      if (event.key === "Escape") onClose();
    };
    doc.addEventListener("keydown", onKey);
    return () => doc.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ownerWord = owner.trim();
  const ownersAssistant = ownerWord === "" ? null : assistantOf(cardFor(ownerWord, "person"));
  const delegateWord = delegate.trim();

  const changeOwner = (word: string) => {
    setOwner(word);
    setOwnerCard(ownerCardFor(word));
  };
  // Switching between a person and an agent starts the choice over: an agent owner has no agent of its own.
  const changeKind = (next: OwnerKind) => {
    if (next === kind) return;
    setKind(next);
    changeOwner("");
    changeDelegate("");
  };
  const changeDelegate = (word: string) => {
    setDelegate(word);
    setDelegateCard(delegateCardFor(word));
  };
  const patchOwner = (patch: Partial<Card>) => setOwnerCard((now) => (now === null ? now : { ...now, ...patch }));
  const patchDelegate = (patch: Partial<Card>) => setDelegateCard((now) => (now === null ? now : { ...now, ...patch }));
  const toggleMode = (mode: Mode) =>
    setModes((now) => (now.includes(mode) ? now.filter((each) => each !== mode) : [...now, mode]));
  const setMetric = (id: number, patch: Partial<Omit<MetricRow, "id">>) =>
    setMetrics((now) => now.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const setApproval = (id: number, text: string) =>
    setApprovals((now) => now.map((row) => (row.id === id ? { ...row, text } : row)));

  const save = async () => {
    if (busy) return;
    const cards: Card[] = [];
    if (ownerCard !== null && ownerWord !== "") cards.push({ ...ownerCard, kind: kindOf(ownerWord) });
    const delegateKept = kind === "person" ? delegateWord : "";
    if (delegateCard !== null && delegateKept !== "") cards.push({ ...delegateCard, kind: "agent" });
    const edit: SeatEdit = {
      owner: ownerWord === "" ? null : ownerWord,
      delegate: delegateKept === "" ? null : delegateKept,
      modes,
      metrics: metrics.map((row) => ({ name: row.name.trim(), target: row.target.trim() === "" ? null : row.target.trim() })),
      approvals: approvals.map((row) => row.text.trim()).filter((text) => text !== ""),
    };
    setBusy(true);
    setProblem(null);
    const answer = await onSave(edit, cards);
    setBusy(false);
    if (answer === null) onClose();
    else setProblem(answer);
  };

  return (
    <Dialog title={`${seat.name} seat`} onClose={onClose} closable testID="seat-dialog">
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <Block title="Owner" hint={seat.ownerFrom === null ? undefined : `Follows ${lastSegment(seat.ownerFrom)}`}>
          <SeatKindPicker kind={kind} canEdit={canEdit} onKind={changeKind} />
          {kind === "person" ? (
            <SeatPersonPicker owner={owner} search={people} label={label} canEdit={canEdit} onOwner={changeOwner} />
          ) : kind === "agent" ? (
            <SeatAgentPicker value={owner} agents={agents} label={label} canEdit={canEdit} fieldLabel="Agent" onAgent={changeOwner} testID="seat-agent-input" />
          ) : null}
        </Block>

        {kind === "person" && ownerWord !== "" ? (
          <Block title={actingLabel(delegateWord, cardFor(ownerWord, "person"))} hint={ownersAssistant === null ? "Optional: one bot that acts for them in this area." : `${label(ownersAssistant)} is ${label(ownerWord)}'s executive assistant. Pick a bot only if another should act here.`}>
            <SeatAgentPicker value={delegate} agents={agents} label={label} canEdit={canEdit} noneLabel={ownersAssistant === null ? "None" : NO_OTHER_BOT} fieldLabel="Agent" onAgent={changeDelegate} testID="seat-delegate-input" />
            {delegateCard === null ? null : (
              <Block title={`How to reach ${label(delegateWord)}`}>
                <ReachFields
                  key={`delegate:${delegateCard.holder}`}
                  card={delegateCard}
                  kind="agent"
                  holderName={label(delegateWord)}
                  idPrefix="seat-delegate"
                  canEdit={canEdit}
                  onChange={patchDelegate}
                />
              </Block>
            )}
          </Block>
        ) : null}

        {ownerCard === null ? null : (
          <Block title={`How to reach ${label(ownerWord)}`}>
            <ReachFields
              key={`owner:${ownerCard.holder}:${kindOf(ownerWord)}`}
              card={ownerCard}
              kind={kindOf(ownerWord)}
              holderName={label(ownerWord)}
              idPrefix="seat"
              canEdit={canEdit}
              onChange={patchOwner}
            />
          </Block>
        )}

        <Block title="Modes" hint="Labels, not rules. With no Manager the chart flags a gap.">
          <View style={styles.chips}>
            {MODES.map((mode) => (
              <Chip
                key={mode}
                role="checkbox"
                label={mode}
                on={modes.includes(mode)}
                hint={MODE_TIPS[mode]}
                disabled={!canEdit}
                onPress={() => toggleMode(mode)}
              />
            ))}
          </View>
        </Block>

        <Block title="Metric" hint="One per area; for another, add a sub-area. Readings go in this area's metrics.csv.">
          {metrics.map((row) => (
            <View key={row.id} style={styles.row}>
              <TextField
                label="Metric name"
                labelHidden
                placeholder="Metric"
                value={row.name}
                onChangeText={(name) => setMetric(row.id, { name })}
                editable={canEdit}
                containerStyle={styles.grow}
              />
              <TextField
                label="Target"
                labelHidden
                placeholder="target, e.g. 2 days"
                value={row.target}
                onChangeText={(target) => setMetric(row.id, { target })}
                editable={canEdit}
                containerStyle={styles.target}
              />
              {canEdit ? (
                <Remove label="Remove metric" onPress={() => setMetrics((now) => now.filter((each) => each.id !== row.id))} />
              ) : null}
            </View>
          ))}
          {canEdit && metrics.length === 0 ? (
            <Button
              label="+ Add metric"
              variant="dialog"
              onPress={() => {
                const id = nextId();
                setMetrics((now) => [...now, { id, name: "", target: "" }]);
              }}
              testID="seat-add-metric"
            />
          ) : null}
        </Block>

        <Block title="Needs approval" hint="Agents read these before they act.">
          {approvals.map((row) => (
            <View key={row.id} style={styles.row}>
              <TextField
                label="Approval rule"
                labelHidden
                placeholder="e.g. Spending over $20 needs the owner's approval."
                value={row.text}
                onChangeText={(text) => setApproval(row.id, text)}
                editable={canEdit}
                containerStyle={styles.grow}
              />
              {canEdit ? (
                <Remove
                  label="Remove rule"
                  onPress={() => setApprovals((now) => now.filter((each) => each.id !== row.id))}
                />
              ) : null}
            </View>
          ))}
          {canEdit ? (
            <Button
              label="+ Add a rule"
              variant="dialog"
              onPress={() => {
                const id = nextId();
                setApprovals((now) => [...now, { id, text: "" }]);
              }}
              testID="seat-add-rule"
            />
          ) : null}
        </Block>
      </ScrollView>

      <View style={styles.footer}>
        {problem === null ? null : (
          <Text variant="error" role="alert" testID="seat-problem">
            {problem}
          </Text>
        )}
        <Text variant="foot" testID="seat-saves-to">
          {`Written to ${seat.about.target}`}
        </Text>
        <DialogActions>
          <Button label={canEdit ? "Cancel" : "Close"} variant="dialog" onPress={onClose} />
          {canEdit ? (
            <Button
              label={busy ? "Saving…" : "Save"}
              variant="dialogPrimary"
              disabled={busy}
              onPress={() => void save()}
              testID="seat-save"
            />
          ) : null}
        </DialogActions>
      </View>
    </Dialog>
  );
}

/** One titled part of the form, with its hint under it. */
function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.block}>
      <Text variant="eyebrow">{title}</Text>
      {children}
      {hint === undefined ? null : <Text variant="hint">{hint}</Text>}
    </View>
  );
}

/** The trailing × on a metric or rule row. */
function Remove({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <Pressable role="button" accessibilityLabel={label} onPress={onPress} hitSlop={8}>
      <Icon name="close" size={14} color={colors.muted} />
    </Pressable>
  );
}

function lastSegment(folder: string): string {
  return folder.slice(folder.lastIndexOf("/") + 1);
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    scroll: { flexGrow: 0 },
    body: { gap: space.x4 },
    block: { gap: space.x2 },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    grow: { flex: 1, minWidth: 0 },
    target: { width: 130 },
    footer: { gap: space.x2 },
  });
