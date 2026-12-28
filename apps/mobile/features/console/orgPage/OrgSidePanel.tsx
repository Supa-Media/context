import { useEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { CloseButton } from "../../design/components/CloseButton";
import { Text } from "../../design/components/Text";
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
import { BotPanelOrgProvider, type SeatMailSent } from "../files/folderPage/areas/botPanelOrg";
import { OrgBotPanel } from "./OrgBotPanel";
import { usePositionMail } from "./positionMailClient";
import { BotState, OrgPersonPanel } from "./OrgPersonPanel";
import { botFolderOf, knownHolder, type KnownHolder } from "./orgPanelFacts";

/**
 * The office's side panel (Dev2's side panel mock, Dec 16, 2026): press a bot or a person in the office, or a seat on
 * the chart, and this opens beside the page without leaving it.
 *
 * - **A bot** is the one bot panel (`OrgBotPanel`), with mail to its position and, opened in place, the seats and
 *   assistant powers editor (`SeatSettingsView`), both handed in through `botPanelOrg`.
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
  /** What opened the panel is gone or hidden (a row in the last panel, the page on a phone): the keyboard starts here. */
  takeFocus?: boolean;
  fill?: boolean;
  onClose: () => void;
  onChanged?: () => void;
  /** The page's last reads, so the next press draws at once. */
  kept?: SeatReads;
  /** Mail to a seat as the reader's own seat (`positionMailClient.ts`); absent, a bot's mail goes to the bot only. */
  mailSeat?: (to: string, text: string) => Promise<SeatMailSent>;
};

export function OrgSidePanel(props: PanelProps) {
  const io = useSeatSettings(props.context, props.selection, props.kept);
  const mailSeat = usePositionMail(props.context);
  return <OrgSidePanelView {...props} mailSeat={mailSeat} io={io} />;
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
  takeFocus = false,
  onClose,
  onChanged,
  mailSeat,
  io,
}: Omit<PanelProps, "context"> & { io: SeatSettingsIO }) {
  const styles = useThemedStyles(makeStyles);
  const panel = useRef<View>(null);
  // Once, as it opens: a later render must not pull the keyboard back.
  const focusAtOpen = useRef(takeFocus);
  useEffect(() => {
    if (focusAtOpen.current) (panel.current as { focus?: () => void } | null)?.focus?.();
  }, []);
  // Escape closes the panel (UI guide section 11), after anything nearer has had the key: a menu, a filled field.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const field = event.target as { tagName?: string; value?: string } | null;
      if ((field?.tagName === "INPUT" || field?.tagName === "TEXTAREA") && field.value) return;
      event.preventDefault();
      close.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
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
      io={io}
    />
  );
  const title = known?.name ?? (resolved.actor !== null ? nameOf(resolved.actor) : resolved.seat ? resolved.seat.title || resolved.seat.id : "Seat");
  const sub =
    kind === "human" ? `Person · ${seatLine(known)}` : kind === "bot" ? `Bot · ${seatLine(known)}` : resolved.actor === null && resolved.seat ? "Vacant seat" : "";

  const person = kind === "human" && known !== null;
  const head = (
    <View style={[styles.head, person && styles.headInBody]}>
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
      <CloseButton onPress={onClose} testID="org-panel-close" />
    </View>
  );

  const memberOf = (id: string) => {
    if (snapshot === null) return null;
    const cast = castOffice(snapshot, people);
    return [...cast.members, ...cast.overflow].find((m) => m.id === id) ?? null;
  };
  const botPanel = kind === "bot" && host !== undefined && botFolder !== null && onSelect !== undefined;
  return (
    <View ref={panel} tabIndex={-1} style={[fill ? styles.fill : styles.panel, styles.noOutline]} testID="org-side-panel">
      {botPanel ? (
        <BotPanelOrgProvider
          value={{
            seats,
            // Its numbered seats, mailed before the bot (Dev2, 2026-12-16: "position first").
            mailSeats: mailSeat === undefined ? [] : (known?.seats ?? []).filter((s) => /^pos-[1-9]\d*$/.test(s.id)).map((s) => ({ id: s.id, title: s.title ?? s.id })),
            mailSeat: mailSeat ?? (async () => ({ error: "Mail to a seat isn't available here." })),
          }}
        >
          <OrgBotPanel host={host} folder={botFolder} onSelect={onSelect} onClose={onClose} />
        </BotPanelOrgProvider>
      ) : person ? (
        <OrgPersonPanel
          known={known}
          head={head}
          memberOf={memberOf}
          onPick={onPick}
          seats={(lead, tail) => (
            <SeatSettingsView
              selection={selection}
              onClose={onClose}
              {...(onChanged === undefined ? {} : { onChanged })}
              nameOf={nameOf}
              bare
              lead={lead}
              tail={tail}
              io={io}
            />
          )}
        />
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

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { width: layout.asideWidth + space.x8, alignSelf: "stretch", borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
    fill: { flex: 1, alignSelf: "stretch" },
    // Focused only to hold the keyboard's place; its rows and buttons draw their own rings.
    noOutline: { outlineStyle: "none" } as never,
    head: { flexDirection: "row", alignItems: "flex-start", gap: space.x3, padding: space.x4 },
    // A person's head scrolls with their panel, inside its padding.
    headInBody: { padding: 0 },
    // The figure is office art, which stays light in both schemes: its tile is the art's paper.
    card: { width: 72, height: 72, borderRadius: radii.card, backgroundColor: officeArt.bubble, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    cardPerson: { borderTopLeftRadius: radii.tile * 2, borderTopRightRadius: radii.tile * 2 },
    grow: { flex: 1, minWidth: 0, gap: 2 },
  });
