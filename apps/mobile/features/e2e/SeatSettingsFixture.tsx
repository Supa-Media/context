import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { easternClock, OfficeView } from "../console/office/OfficeView";
import type { OfficeSelection } from "../console/office/officeModel";
import { SeatSettingsView } from "../console/settings/organization/SeatSettingsPanel";
import type { PowerLink, SeatPosition, SeatSelection } from "../console/settings/organization/seatSettings";
import { withPower } from "../console/settings/organization/seatSettings";
import type { SeatSettingsIO } from "../console/settings/organization/useSeatSettings";
import { useColors } from "../design/theme";
import { space } from "../design/tokens";
import { OFFICE_FIXTURE, OFFICE_NOW, OFFICE_PEOPLE, OFFICE_PLACE } from "./OfficeFixture";

/**
 * `screen=seat-settings`: the live office with the seat settings panel open beside it (340 wide), on the office
 * fixture's invented organization. The executive assistant (@hermes) is selected: two seats, a card that runs on a
 * timer, and an Acts-for link to the chief executive carrying mail and routine. Press another figure or desk to
 * open it. Writes land in memory; nothing here reaches a gateway. On a phone the panel is the page.
 */
const HELD = ["pos-3"];

function initialPositions(): SeatPosition[] {
  return OFFICE_FIXTURE.positions.map((p) => ({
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

const nameOf = (actor: string) => {
  const holder = OFFICE_FIXTURE.positions.find((p) => p.holder?.handle.replace(/^@/, "") === actor)?.holder;
  return holder?.kind === "human" ? (OFFICE_PEOPLE.get(actor) ?? `@${actor}`) : (holder?.name ?? actor.charAt(0).toUpperCase() + actor.slice(1));
};

export function SeatSettingsFixture() {
  const colors = useColors();
  const phone = useWindowDimensions().width < 880;
  const [positions, setPositions] = useState(initialPositions);
  const [links, setLinks] = useState<PowerLink[]>([
    { from: "pos-12", to: "pos-1", areas: [], actions: [], powers: ["mail", "routine"], grantedBy: "pos-1" },
  ]);
  const [cards, setCards] = useState<Record<string, Record<string, string>>>({
    hermes: { bot: "hermes", runtime: "loop", checks_every: "15" },
    quill: { bot: "claude", harness: "claude-code", runs_on: "cloudflare" },
    sketch: { bot: "grok", paused: "true" },
  });
  const [selection, setSelection] = useState<SeatSelection>({ kind: "actor", id: "hermes" });
  const [open, setOpen] = useState(true);
  const actor = selection.kind === "actor" ? selection.id : positions.find((p) => p.id === selection.id)?.actor ?? null;
  const io: SeatSettingsIO = useMemo(
    () => ({
      data: {
        chart: { positions, links, rules: [], authorizedHumans: {} },
        version: 3,
        stale: false,
        held: HELD,
        cards: Object.fromEntries(Object.keys(cards).map((a) => [a, `bots/ada/${a}/about.md`])),
      },
      card: actor && cards[actor] ? { path: `bots/ada/${actor}/about.md`, etag: "card", props: cards[actor] } : null,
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
    [actor, cards, links, positions],
  );
  const pick = (picked: OfficeSelection | null) => {
    if (!picked) return setOpen(false);
    setSelection(picked.kind === "actor" ? { kind: "actor", id: picked.id.replace(/^@/, "") } : { kind: "position", id: picked.id });
    setOpen(true);
  };
  const panel = open ? (
    <SeatSettingsView selection={selection} onClose={() => setOpen(false)} io={io} fill={phone} nameOf={nameOf} />
  ) : null;
  if (phone && panel) return <View style={[styles.fill, { backgroundColor: colors.ground }]}>{panel}</View>;
  return (
    <View style={[styles.row, { backgroundColor: colors.ground }]}>
      <ScrollView style={styles.fill} contentContainerStyle={styles.page}>
        <OfficeView
          snapshot={OFFICE_FIXTURE}
          people={OFFICE_PEOPLE}
          place={OFFICE_PLACE}
          heading={{ label: "The real org", clock: easternClock(OFFICE_NOW), line: "Press anyone to open their settings." }}
          selected={null}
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
