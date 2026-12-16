import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { PressRow } from "../../design/components/PressRow";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { useThemedStyles, type Colors } from "../../design/theme";
import { layout, radii, space } from "../../design/tokens";
import { officeArt } from "../../design/tokens/officeColors";
import type { FolderPageHost } from "../files/folderPage/useFolderPage";
import { castOffice } from "../office/officeCast";
import { OfficeAvatar } from "../office/OfficeFloor";
import type { OfficeSelection, OrgLiveSnapshot } from "../office/officeModel";
import { defaultActorName, SeatSettingsView } from "../settings/organization/SeatSettingsPanel";
import { resolveSelection } from "../settings/organization/seatSettings";
import { useSeatSettings, type SeatReads, type SeatSettingsIO } from "../settings/organization/useSeatSettings";
import type { ConsoleContext } from "../types";
import { OrgBotPanel } from "./OrgBotPanel";
import { botFolderOf, knownHolder, type KnownHolder } from "./orgPanelFacts";

type Tab = "bot" | "seats";

/**
 * The office's side panel (Dev2's side panel mock, Dec 16, 2026): press a bot or a person in the office, or a seat on
 * the chart, and this opens beside the page without leaving it.
 *
 * - **A bot** is the Bots page's own panel (`OrgBotPanel`): its logo, status, spend, Activity, Mail and Setup, where its
 *   harness, model, backup and run settings are ("use the same panel as the bots page"). A Seats tab beside it holds its
 *   seats and assistant powers (`SeatSettingsView`).
 * - **A person** gets a card: their figure, `@handle`, seats, what their seats owe, and who assists them, then their
 *   seats and powers.
 *
 * Whatever the office already read is drawn at once (`knownHolder`); the chart read fills in the rest, and the last
 * one read is kept, so the next press draws straight away (`useSeatSettings`).
 */
type PanelProps = {
  context: Pick<ConsoleContext, "id" | "slug" | "role">;
  selection: OfficeSelection;
  /** The office as last drawn, or null while it loads or on the chart. */
  snapshot: OrgLiveSnapshot | null;
  /** Account id to `@handle`, from the workspace's members. */
  people: ReadonlyMap<string, string>;
  /** The folder page's host, for the Bots page's panel; absent where there is none and the seats panel shows instead. */
  host?: FolderPageHost;
  /** Opens a note or folder the bot's panel links to. */
  onSelect?: (path: string) => void;
  /** Opens another holder's panel: an assistant pressed on a person's card. */
  onPick: (selection: OfficeSelection) => void;
  fill?: boolean;
  onClose: () => void;
  onChanged?: () => void;
  /** The page's last reads, so the next press draws at once. */
  kept?: SeatReads;
};

export function OrgSidePanel(props: PanelProps) {
  const io = useSeatSettings(props.context, props.selection, props.kept);
  return <OrgSidePanelView {...props} io={io} />;
}

/** The panel drawn from its reads and writes, so a fixture can draw it with writes kept in memory. */
export function OrgSidePanelView({
  selection,
  snapshot,
  people,
  host,
  onSelect,
  onPick,
  fill = false,
  onClose,
  onChanged,
  io,
}: Omit<PanelProps, "context"> & { io: SeatSettingsIO }) {
  const styles = useThemedStyles(makeStyles);
  const [tab, setTab] = useState<Tab>("bot");
  const positions = io.data?.chart.positions ?? [];
  const known = useMemo(() => knownHolder(snapshot, people, selection), [snapshot, people, selection]);
  const resolved = resolveSelection(positions, selection);
  const kind = resolved.kind ?? known?.kind ?? null;
  const member = useMemo(() => {
    if (snapshot === null || known === null) return null;
    const cast = castOffice(snapshot, people);
    return [...cast.members, ...cast.overflow].find((m) => m.id === known.id) ?? null;
  }, [snapshot, people, known]);
  const nameOf = (actor: string) => {
    if (known !== null && actor.replace(/^@/, "") === known.id.replace(/^@/, "")) return known.name;
    return people.get(actor) ?? snapshotName(snapshot, actor, people) ?? defaultActorName(actor, positions);
  };
  const botFolder = resolved.actor === null ? null : botFolderOf(io.data?.cards[resolved.actor]);
  const seats = (
    <SeatSettingsView
      selection={selection}
      onClose={onClose}
      {...(onChanged === undefined ? {} : { onChanged })}
      nameOf={nameOf}
      bare
      lead={kind === "human" && known !== null ? <PersonFacts known={known} onPick={onPick} /> : null}
      io={io}
    />
  );
  const title = known?.name ?? (resolved.actor !== null ? nameOf(resolved.actor) : resolved.seat ? resolved.seat.title || resolved.seat.id : "Seat");
  const sub =
    kind === "human" ? `Person · ${seatLine(known)}` : kind === "bot" ? `Bot · ${seatLine(known)}` : resolved.actor === null && resolved.seat ? "Vacant seat" : "";

  const head = (
    <View style={styles.head}>
      <View style={[styles.card, kind === "human" && styles.cardPerson]}>{member !== null ? <OfficeAvatar member={member} size={64} /> : null}</View>
      <View style={styles.grow}>
        <Text variant="paneTitle" role="heading" aria-level={2} numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text variant="rowSub" numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
        {kind === "bot" && member !== null ? <BotState status={member.status} /> : null}
      </View>
      <Button kind="icon" label="Close" onPress={onClose} icon={({ size, color }) => <Icon name="close" size={size} color={color} />} testID="org-panel-close" />
    </View>
  );

  const botPanel = kind === "bot" && host !== undefined && botFolder !== null && onSelect !== undefined;
  return (
    <View style={fill ? styles.fill : styles.panel} testID="org-side-panel">
      {botPanel ? (
        <>
          <View style={styles.tabs}>
            <ViewSwitch<Tab>
              options={[
                { value: "bot", label: "Bot" },
                { value: "seats", label: "Seats and powers" },
              ]}
              value={tab}
              onChange={setTab}
              label="Show"
              testID="org-panel-tab"
            />
          </View>
          {tab === "bot" ? (
            <OrgBotPanel host={host} folder={botFolder} onSelect={onSelect} onClose={onClose} />
          ) : (
            <>
              {head}
              {seats}
            </>
          )}
        </>
      ) : (
        <>
          {head}
          {seats}
        </>
      )}
    </View>
  );
}

function snapshotName(snapshot: OrgLiveSnapshot | null, actor: string, people: ReadonlyMap<string, string>): string | null {
  const bare = actor.replace(/^@/, "");
  const held = snapshot?.positions.find((p) => p.holder !== null && p.holder.handle.replace(/^@/, "") === bare);
  if (held?.holder == null) return null;
  return held.holder.kind === "human" ? (people.get(held.holder.handle) ?? null) : (held.holder.name ?? null);
}

/** "Product lead", or "Product lead and 1 more". */
function seatLine(known: KnownHolder | null): string {
  const titles = (known?.seats ?? []).map((s) => s.title ?? s.id);
  if (titles.length === 0) return "No seat";
  return titles.length === 1 ? titles[0]! : `${titles[0]} and ${titles.length - 1} more`;
}

function BotState({ status }: { status: string }) {
  if (status === "offline") return <StatusWords tone="blocked">Offline</StatusWords>;
  if (status === "paused") return <StatusWords tone="waiting">Paused</StatusWords>;
  if (status === "never") return <Text variant="rowSub">Not started</Text>;
  return <StatusWords tone="ok">{status === "idle" ? "Idle, answers its mail" : "Online"}</StatusWords>;
}

/** A person's card under their head: what their seats owe, and who assists them. */
function PersonFacts({ known, onPick }: { known: KnownHolder; onPick: (selection: OfficeSelection) => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.facts} testID="org-panel-person">
      <View style={styles.figures}>
        <Figure value={known.open} words="Open" />
        <Figure value={known.overdue} words="Overdue" hot={known.overdue > 0} />
        <Figure value={known.closed7d ?? "–"} words="Closed, 7 days" />
      </View>
      <View style={styles.section}>
        <Text variant="sectionHead">Assistant</Text>
        {known.assistants.length === 0 ? (
          <Text variant="rowSub">No assistant. Their mail and asks come to them.</Text>
        ) : (
          known.assistants.map((a) => (
            <PressRow key={a.id} onPress={() => onPick({ kind: "actor", id: a.id })} accessibilityLabel={`Open ${a.name}`} style={styles.pick} testID={`org-panel-assistant-${a.id}`}>
              <Text variant="rowTitle">{a.name}</Text>
              <Text variant="rowSub">Holds assistant powers for them</Text>
            </PressRow>
          ))
        )}
      </View>
    </View>
  );
}

function Figure({ value, words, hot = false }: { value: number | string; words: string; hot?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.figure}>
      <Text variant="rowSub">{words}</Text>
      <Text variant="paneTitle" style={hot ? styles.hot : undefined}>
        {value}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { width: layout.asideWidth + space.x8, alignSelf: "stretch", borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
    fill: { flex: 1, alignSelf: "stretch" },
    tabs: { paddingHorizontal: space.x4, paddingTop: space.x3 },
    head: { flexDirection: "row", alignItems: "flex-start", gap: space.x3, padding: space.x4 },
    // The figure is office art, which stays light in both schemes: its tile is the art's paper.
    card: { width: 72, height: 72, borderRadius: radii.card, backgroundColor: officeArt.bubble, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    cardPerson: { borderTopLeftRadius: radii.tile * 2, borderTopRightRadius: radii.tile * 2 },
    grow: { flex: 1, minWidth: 0, gap: 2 },
    facts: { gap: space.x5 },
    figures: { flexDirection: "row", gap: space.x2 },
    figure: { flex: 1, minWidth: 0, paddingVertical: space.x2, paddingHorizontal: space.x3, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2 },
    hot: { color: colors.critText },
    section: { gap: space.x2 },
    pick: { paddingVertical: space.x2 },
  });
