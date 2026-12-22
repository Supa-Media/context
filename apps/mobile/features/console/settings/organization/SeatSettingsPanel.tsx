/**
 * The seat settings side panel (Supa HQ, Dev2 2026-12-16; mock `org-sim/office-mockup`): press a seat or a bot in
 * the office or on the org chart and this opens beside the page, 340 wide (UI guide 4, Side panels). It changes:
 *
 * - **Seats**: leave one, or take another, saying first who loses it. The find-in-panel picker is the bot picker
 *   Sayo picked (UI guide 3, bot picker A): a find box, then the seats grouped, vacant first.
 * - **How it runs** and **Active**, for a bot whose card is in the workspace's bots folder.
 * - **Assistant powers** (mail, obligations, routine, personal) on its Acts-for links, owners only.
 *
 * Every change is a note or chart write an agent can make the same way (`useSeatSettings`). A seat held on
 * today's route (Sayo's Product & Growth, `CONTEXT_ORG_CORE_HOLD`) is shown and never changed here.
 */

import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button, PressRow } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { TextField } from "../../../design/components/Input";
import { SwipeChoice } from "../../../design/components/sketch/SwipeChoice";
import { StatusWords } from "../../../design/components/StatusWords";
import { Switch } from "../../../design/components/Switch";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { layout, space } from "../../../design/tokens";
import type { ConsoleContext } from "../../types";
import {
  assistantLinks,
  findPosition,
  heldBack,
  pauseChange,
  pausedOf,
  POWERS,
  resolveSelection,
  RUN_MODES,
  runModeChange,
  runModeOf,
  seatChoices,
  seatsOf,
  type SeatChoice,
  type SeatPosition,
  type SeatSelection,
} from "./seatSettings";
import { useSeatSettings, type SeatSettingsIO } from "./useSeatSettings";

export type { SeatSelection } from "./seatSettings";

/** A bot's folder name in words: `grok-bot` → "Grok bot". A person's id stays hidden behind their seat. */
export function defaultActorName(actor: string, positions: readonly SeatPosition[]): string {
  const seat = positions.find((p) => p.actor === actor);
  if (seat?.kind === "human") return `The ${seat.title || seat.id}`;
  const words = actor.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Pending = { seat: string; holder: string | null; words: string };

type PanelProps = {
  context: Pick<ConsoleContext, "id" | "slug" | "role">;
  selection: SeatSelection;
  onClose: () => void;
  /** After any save, so the page beside it can redraw its chart. */
  onChanged?: () => void;
  /** Names an actor (a bot's folder name, a person's id); the default reads the chart. */
  nameOf?: (actor: string) => string;
  /** On a phone the panel is the page: full width. Beside a page it is 340. */
  fill?: boolean;
  /** Drawn under another head (the office's side panel, `orgPage/OrgSidePanel.tsx`): no head of its own, full width. */
  bare?: boolean;
  /** Drawn first in the panel's scroll: a person's facts in the office's side panel. */
  lead?: ReactNode;
  /** Drawn last in the panel's scroll: a person's assistant and what they wait on. */
  tail?: ReactNode;
};

export function SeatSettingsPanel(props: PanelProps) {
  const io = useSeatSettings(props.context, props.selection);
  return <SeatSettingsView {...props} io={io} />;
}

/** The panel drawn from its reads and writes, so a fixture can draw it with writes kept in memory. */
export function SeatSettingsView({ selection, onClose, onChanged, nameOf, fill = false, bare = false, lead = null, tail = null, io }: Omit<PanelProps, "context"> & { io: SeatSettingsIO }) {
  const styles = useThemedStyles(makeStyles);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [runProblem, setRunProblem] = useState("");
  const positions = io.data?.chart.positions ?? [];
  const { seat, actor, kind } = resolveSelection(positions, selection);
  const name = (who: string) => nameOf?.(who) ?? defaultActorName(who, positions);
  const hold = io.data?.held ?? [];
  const mine = seatsOf(positions, actor);
  const done = (promise: Promise<void>) => void promise.then(() => onChanged?.());

  const confirm = () => {
    if (!pending) return;
    setPending(null);
    done(io.moveSeat(pending.seat, pending.holder));
  };
  const take = (choice: SeatChoice) => {
    if (!actor || choice.locked) return;
    setPending({
      seat: choice.id,
      holder: actor,
      words: `Give ${choice.title} to ${name(actor)}?${choice.loses ? ` ${choice.loses} loses it.` : ""} Mail to the seat follows the new holder.`,
    });
  };
  const leave = (position: SeatPosition) =>
    setPending({
      seat: position.id,
      holder: null,
      words: `Leave ${position.title || position.id}? It goes vacant, and mail to it goes to its manager.`,
    });

  const title = actor ? name(actor) : seat ? seat.title || seat.id : "Seat";
  const sub = !actor ? "Vacant seat" : kind === "bot" ? "Bot" : kind === "human" ? "Person" : "Holds no seat";
  const card = io.card;
  const paused = card ? pausedOf(card.props) : false;
  const runMode = card ? runModeOf(card.props) : null;
  const links = io.data ? assistantLinks(io.data.chart, actor) : [];
  const anyHeld = mine.some((p) => heldBack(positions, p.id, hold)) || (seat !== null && heldBack(positions, seat.id, hold));
  const choices = actor ? seatChoices(positions, actor, kind, query, hold, name) : null;
  const holders = !actor && seat ? candidateHolders(positions, seat, query, name) : [];

  return (
    <View style={fill || bare ? styles.fill : styles.panel} testID="seat-settings-panel">
      {bare ? null : (
      <View style={styles.head}>
        <View style={styles.grow}>
          <Text variant="paneTitle" role="heading" aria-level={2} numberOfLines={1}>
            {title}
          </Text>
          <Text variant="rowSub">{sub}</Text>
        </View>
        <Button kind="icon" label="Close" onPress={onClose} icon={({ size, color }) => <Icon name="close" size={size} color={color} />} testID="seat-settings-close" />
      </View>
      )}
      <ScrollView contentContainerStyle={[styles.body, bare && styles.bareBody]}>
        {lead}
        {card && !bare ? (
          <StatusWords tone={paused ? "waiting" : "ok"} testID="seat-settings-status">
            {paused ? "Paused" : "Active"}
          </StatusWords>
        ) : null}
        {io.busy && !io.data ? <Text variant="rowSub">Loading the chart…</Text> : null}
        {io.error ? (
          <Text variant="rowSub" accessibilityRole="alert" testID="seat-settings-error">
            {io.error}
          </Text>
        ) : null}
        {anyHeld ? (
          <Text variant="rowSub" testID="seat-settings-held">
            Some of these seats stay on today's route until Sayo confirms the new chart. They show here and can't be changed.
          </Text>
        ) : null}

        {pending ? (
          <View style={styles.confirm} testID="seat-settings-confirm">
            <Text variant="body">{pending.words}</Text>
            <View style={styles.row}>
              <Button kind="primary" label={pending.holder ? "Give seat" : "Leave seat"} disabled={io.busy} onPress={confirm} testID="seat-settings-confirm-yes" />
              <TextLink label="Cancel" onPress={() => setPending(null)} />
            </View>
          </View>
        ) : null}

        {actor ? (
          <View style={styles.section}>
            <Text variant="sectionHead">Seats</Text>
            {mine.length === 0 ? <Text variant="rowSub">No seat yet. Mail sent to a role won't reach {title}.</Text> : null}
            {mine.map((p) => {
              const boss = p.parent ? findPosition(positions, p.parent) : null;
              const locked = heldBack(positions, p.id, hold) || p.noteWritable !== true;
              return (
                <View key={p.id} style={styles.seatRow} testID={`seat-settings-seat-${p.id}`}>
                  <View style={styles.grow}>
                    <Text variant="rowTitle">{p.title || p.id}</Text>
                    <Text variant="rowSub">Reports to {boss ? `${boss.title || boss.id}${!boss.actor ? " (vacant)" : boss.kind === "bot" ? ` (${name(boss.actor)})` : ""}` : "nobody"}</Text>
                    <Text variant="treeMetaMono">role:{p.aliases?.[0] ?? p.id}</Text>
                  </View>
                  <TextLink label="Leave seat" disabled={locked || io.busy} onPress={() => leave(p)} testID={`seat-settings-leave-${p.id}`} />
                </View>
              );
            })}
          </View>
        ) : null}

        {kind === "bot" ? (
          <View style={styles.section}>
            <Text variant="sectionHead">How it runs</Text>
            {card && runMode ? (
              <>
                <View style={styles.row} role="radiogroup" aria-label="How it runs">
                  {RUN_MODES.map(({ mode, label }) => (
                    <SwipeChoice
                      key={mode}
                      radio
                      label={label}
                      on={runMode === mode}
                      disabled={io.busy}
                      onPress={() => {
                        if (runMode === mode) return;
                        const change = runModeChange(card.props, mode);
                        if ("problem" in change) return setRunProblem(change.problem);
                        setRunProblem("");
                        done(io.setCardFields(change.fields));
                      }}
                      testID={`seat-settings-run-${mode}`}
                    />
                  ))}
                </View>
                {runMode === "runner" ? <Text variant="rowSub">It runs on its person's computer.</Text> : null}
                {runProblem ? <Text variant="rowSub" accessibilityRole="alert">{runProblem}</Text> : null}
                <View style={styles.switchRow}>
                  <Text variant="rowTitle" style={styles.grow}>
                    {paused ? "Paused: works on nothing" : "Active: answers its mail"}
                  </Text>
                  <Switch label="Active" value={!paused} disabled={io.busy} onValueChange={(on) => done(io.setCardFields(pauseChange(card.props, !on)))} testID="seat-settings-active" />
                </View>
              </>
            ) : (
              <Text variant="rowSub">Its card isn't in this workspace's bots folder. Change how it runs on the Bots page.</Text>
            )}
          </View>
        ) : null}

        {links.map(({ index, link, person, powers }) => (
          <View key={`${link.from}-${link.to}-${index}`} style={styles.section} testID={`seat-settings-powers-${person.id}`}>
            <Text variant="sectionHead">Assistant powers for {person.title || person.id}</Text>
            {!io.owner ? <Text variant="rowSub">Only a workspace owner changes these.</Text> : null}
            {POWERS.map((power) => (
              <View key={power.key} style={styles.switchRow}>
                <View style={styles.grow}>
                  <Text variant="rowTitle">{power.label}</Text>
                  <Text variant="rowSub">{power.detail}</Text>
                </View>
                <Switch
                  label={power.label}
                  value={powers.has(power.key)}
                  disabled={!io.owner || io.busy || heldBack(positions, person.id, hold) || io.data?.stale === true}
                  onValueChange={(on) => done(io.setPower(index, power.key, on))}
                  testID={`seat-settings-power-${power.key}`}
                />
              </View>
            ))}
          </View>
        ))}
        {choices || seat ? (
          <View style={styles.section}>
            <Text variant="sectionHead">{actor ? "Give another seat" : "Give this seat to"}</Text>
            <TextField label={actor ? "Find a seat" : "Find a bot or person"} value={query} onChangeText={setQuery} autoCapitalize="none" autoCorrect={false} testID="seat-settings-find" />
            {choices ? (
              <>
                <ChoiceGroup title="Vacant" rows={choices.vacant} onPick={take} busy={io.busy} />
                <ChoiceGroup title="Held" rows={choices.held} onPick={take} busy={io.busy} />
              </>
            ) : (
              holders.map((h) => (
                <PressRow
                  key={h.actor}
                  accessibilityLabel={`Give the seat to ${h.label}`}
                  disabled={io.busy || !seat || heldBack(positions, seat.id, hold) || seat.noteWritable !== true}
                  onPress={() =>
                    seat &&
                    setPending({ seat: seat.id, holder: h.actor, words: `Give ${seat.title || seat.id} to ${h.label}?` })
                  }
                  testID={`seat-settings-holder-${h.actor}`}
                >
                  <View style={styles.pickRow}>
                    <Text variant="rowTitle">{h.label}</Text>
                    <Text variant="rowSub">{h.detail}</Text>
                  </View>
                </PressRow>
              ))
            )}
          </View>
        ) : null}

        {tail}
      </ScrollView>
    </View>
  );
}

function ChoiceGroup({ title, rows, onPick, busy }: { title: string; rows: SeatChoice[]; onPick: (row: SeatChoice) => void; busy: boolean }) {
  const styles = useThemedStyles(makeStyles);
  if (!rows.length) return null;
  return (
    <View role="list" aria-label={title}>
      <Text variant="treeMeta" style={styles.groupHead}>
        {title}
      </Text>
      {rows.map((row) => (
        <PressRow key={row.id} accessibilityLabel={`${row.title}${row.loses ? `, now ${row.loses}` : ", vacant"}`} disabled={busy || row.locked} onPress={() => onPick(row)} testID={`seat-settings-choice-${row.id}`}>
          <View style={styles.pickRow}>
            <Text variant="rowTitle">{row.title}</Text>
            <Text variant="rowSub">
              {row.loses ? `Now ${row.loses} · ` : ""}
              {row.detail}
              {row.locked ? " · can't change" : ""}
            </Text>
          </View>
        </PressRow>
      ))}
    </View>
  );
}

/** Who could hold a vacant seat: the bots or people already holding a seat of its kind. */
function candidateHolders(positions: readonly SeatPosition[], seat: SeatPosition, query: string, name: (actor: string) => string) {
  const q = query.trim().toLowerCase();
  const actors = [...new Set(positions.filter((p) => p.kind === seat.kind && p.actor).map((p) => p.actor as string))];
  return actors
    .map((actor) => ({ actor, label: name(actor), detail: positions.filter((p) => p.actor === actor).map((p) => p.title || p.id).join(", ") }))
    .filter((h) => !q || h.label.toLowerCase().includes(q) || h.actor.includes(q))
    .sort((a, b) => a.label.localeCompare(b.label));
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { width: layout.asideWidth, alignSelf: "stretch", borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
    fill: { flex: 1, alignSelf: "stretch" },
    head: { flexDirection: "row", alignItems: "center", gap: space.x3, padding: space.x4 },
    body: { paddingHorizontal: space.x4, paddingBottom: space.x6, gap: space.x5 },
    bareBody: { paddingTop: space.x4 },
    section: { gap: space.x2 },
    row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x3 },
    grow: { flex: 1, minWidth: 0 },
    seatRow: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    switchRow: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 44 },
    pickRow: { paddingVertical: space.x2 },
    groupHead: { color: colors.muted, paddingTop: space.x2 },
    confirm: { gap: space.x2, paddingVertical: space.x3, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  });
