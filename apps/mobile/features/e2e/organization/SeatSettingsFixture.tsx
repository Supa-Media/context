import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { easternClock, OfficeView } from "../../../../../packages/organization/screens/office/OfficeView";
import type { OfficeSelection, OrgLiveSnapshot } from "../../../../../packages/organization/screens/office/officeModel";
import { OrgSidePanelView } from "../../../../../packages/organization/screens/page/OrgSidePanel";
import type { PowerLink, SeatPosition, SeatSelection } from "../../../../../packages/organization/screens/settings/seatSettings";
import { withPower } from "../../../../../packages/organization/screens/settings/seatSettings";
import type { SeatSettingsIO } from "../../../../../packages/organization/screens/settings/useSeatSettings";
import { useColors } from "../../design/theme";
import { space } from "../../design/tokens";
import { BotLookupsScope } from "../../../../../packages/bots/screens/page/botHealth";
import { useBotsFixtureHost, type FixtureCard } from "../BotsPageFixture";
import { OFFICE_FIXTURE, OFFICE_NOW, OFFICE_PEOPLE, OFFICE_PLACE } from "./OfficeFixture";

/** The office's bots as the Bots page's cards, so a pressed bot opens the Bots page's own panel. */
function botCards(snapshot: OrgLiveSnapshot): FixtureCard[] {
  return [
    ...new Map(
      snapshot.positions.flatMap((p) =>
        p.holder?.kind === "bot" ? [[p.holder.handle, [p.holder.handle, p.holder.name ?? p.holder.handle, "@ada", "mail", false] as FixtureCard] as const] : [],
      ),
    ).values(),
  ];
}

/**
 * `screen=seat-settings`: the live office with its side panel open beside it (`OrgSidePanelView`), on the office
 * fixture's invented organization. The executive assistant (@hermes) is selected: two seats, a card that runs on a
 * timer, and an Acts-for link to the chief executive carrying mail and routine. Press another figure or desk to
 * open it. Writes land in memory; nothing here reaches a gateway. On a phone the panel is the page.
 */
const HELD = ["pos-3"];

function initialPositions(snapshot: OrgLiveSnapshot): SeatPosition[] {
  return snapshot.positions.map((p) => ({
    id: p.id,
    title: p.id === "pos-12" ? "Executive assistant" : (p.title ?? p.id),
    kind: p.holder?.kind ?? "bot",
    actor: p.holder ? p.holder.handle.replace(/^@/, "") : null,
    parent: p.parent,
    areas: [...p.areas],
    path: `organization/positions/${p.id}.md`,
    etag: `e-${p.id}`,
    noteWritable: true,
    aliases: [(p.title ?? p.id).toLowerCase().replace(/[^a-z0-9]+/g, "-")],
  }));
}

/** `who=` opens someone else first: `who=aaaa…1` a person, `who=pos-2` a seat. */
function first(who: string | null): SeatSelection | null {
  if (!who) return null;
  return who.startsWith("pos-") ? { kind: "position", id: who } : { kind: "actor", id: who };
}

/** What was pressed, as the side panel's selection names it. */
export function seatSelection(picked: OfficeSelection): SeatSelection {
  return picked.kind === "actor" ? { kind: "actor", id: picked.id.replace(/^@/, "") } : { kind: "position", id: picked.id };
}

/**
 * The side panel over an invented office, its reads and writes kept in memory: this screen's and the org page
 * fixture's. `snapshot` is read once.
 */
export function FixtureSidePanel({
  snapshot,
  selection,
  onPick,
  onClose,
  fill,
  takeFocus = false,
}: {
  snapshot: OrgLiveSnapshot;
  selection: SeatSelection;
  onPick: (selection: OfficeSelection) => void;
  onClose: () => void;
  fill: boolean;
  takeFocus?: boolean;
}) {
  const [cardList] = useState(() => botCards(snapshot));
  const { host, lookups } = useBotsFixtureHost(cardList);
  const [positions, setPositions] = useState(() => initialPositions(snapshot));
  const [links, setLinks] = useState<PowerLink[]>([
    { from: "pos-12", to: "pos-1", areas: [], actions: [], powers: ["mail", "routine"], grantedBy: "pos-1" },
  ]);
  const [cards, setCards] = useState<Record<string, Record<string, string>>>({
    hermes: { bot: "hermes", runtime: "loop", checks_every: "15" },
    quill: { bot: "claude", harness: "claude-code", runs_on: "cloudflare" },
    sketch: { bot: "grok", paused: "true" },
  });
  const actor = selection.kind === "actor" ? selection.id : positions.find((p) => p.id === selection.id)?.actor ?? null;
  const io: SeatSettingsIO = useMemo(
    () => ({
      data: {
        chart: { positions, links, rules: [], authorizedHumans: {} },
        version: 3,
        stale: false,
        held: HELD,
        cards: Object.fromEntries(cardList.map(([slug]) => [slug, `bots/${slug}/about.md`])),
      },
      card: actor && cards[actor] ? { path: `bots/${actor}/about.md`, etag: "card", props: cards[actor] } : null,
      error: "",
      busy: false,
      owner: true,
      reload: async () => {},
      moveSeat: async (seat, holder) => setPositions((all) => all.map((p) => (p.id === seat ? { ...p, actor: holder } : p))),
      setPower: async (index, power, on) => setLinks((all) => withPower(all, index, power, on)),
      setCardFields: async (fields) => {
        if (!actor) return;
        setCards((all) => {
          const next = { ...(all[actor] ?? {}) };
          for (const [k, v] of Object.entries(fields)) {
            if (v === null) delete next[k];
            else next[k] = v;
          }
          return { ...all, [actor]: next };
        });
      },
    }),
    [actor, cardList, cards, links, positions],
  );
  return (
    <BotLookupsScope lookups={lookups}>
      <OrgSidePanelView selection={selection} snapshot={snapshot} people={OFFICE_PEOPLE} host={host} onSelect={() => {}} mailSeat={async (to) => ({ path: `inbox/mail/direct/pos-1--${to}.md` })} onPick={onPick} onClose={onClose} io={io} fill={fill} takeFocus={takeFocus} />
    </BotLookupsScope>
  );
}

export function SeatSettingsFixture() {
  const colors = useColors();
  const phone = useWindowDimensions().width < 880;
  const [selection, setSelection] = useState<SeatSelection>(() => (first(new URLSearchParams(globalThis.location?.search ?? "").get("who")) ?? { kind: "actor", id: "hermes" }));
  const [open, setOpen] = useState(true);
  const pick = (picked: OfficeSelection | null) => {
    if (!picked) return setOpen(false);
    setSelection(seatSelection(picked));
    setOpen(true);
  };
  const panel = open ? <FixtureSidePanel snapshot={OFFICE_FIXTURE} selection={selection} onPick={pick} onClose={() => setOpen(false)} fill={phone} /> : null;
  if (phone && panel) return <View style={[styles.fill, { backgroundColor: colors.ground }]}>{panel}</View>;
  return (
    <View style={[styles.row, { backgroundColor: colors.ground }]}>
      <ScrollView style={styles.fill} contentContainerStyle={styles.page}>
        <OfficeView
          snapshot={OFFICE_FIXTURE}
          people={OFFICE_PEOPLE}
          place={OFFICE_PLACE}
          heading={{ label: "The real org", clock: easternClock(OFFICE_NOW), line: "Press anyone to open their settings." }}
          selected={open ? selection : null}
          onSelect={pick}
        />
      </ScrollView>
      {panel}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  fill: { flex: 1 },
  page: { padding: space.x4, gap: space.x3 },
});
