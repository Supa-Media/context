import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { OfficePane } from "../console/office/OfficePane";
import { OfficeView } from "../console/office/OfficeView";
import type { OrgReplay, ReplayEvent } from "../console/office/officeReplay";
import type { OrgLiveIO } from "../console/office/useOrgLiveIO";
import type { OfficeSelection, OrgLiveSnapshot } from "../console/office/officeModel";
import { Text } from "../design/components/Text";
import { useColors } from "../design/theme";
import { space } from "../design/tokens";

/**
 * `screen=office`: the live office on an invented organization shaped like the live org read
 * (`/files/org-live`): people and bots across every floor, a paused and an idle bot on a break, an offline
 * bot at a dark desk, a vacant seat, a bot never started, recent mail and one open vote. A press shows what
 * it selected under the office; nothing here reaches a gateway.
 */
export const OFFICE_NOW = Date.parse("2026-12-16T15:00:00Z");
const MIN = 60 * 1000;

const owed = (working: number, waiting: number) => ({ open: working + waiting, working, waiting, overdue: 0 });

export const OFFICE_FIXTURE: OrgLiveSnapshot = {
  at: OFFICE_NOW,
  positions: [
    { id: "pos-1", title: "Chief executive", areas: ["company"], parent: null, holder: { handle: "@ada", kind: "human" }, obligations: owed(1, 2) },
    { id: "pos-2", title: "Chief of staff", areas: ["company"], parent: "pos-1", holder: { handle: "@ledger", kind: "bot", status: "offline" }, obligations: { ...owed(0, 6), closed7d: 9 } },
    { id: "pos-3", title: "Head of product", areas: ["product"], parent: "pos-1", holder: { handle: "@lin", kind: "human" }, obligations: owed(0, 1) },
    { id: "pos-4", title: "Product manager", areas: ["product"], parent: "pos-3", holder: { handle: "@quill", kind: "bot", status: "online" }, obligations: owed(2, 5) },
    { id: "pos-5", title: "Design", areas: ["design"], parent: "pos-3", holder: { handle: "@sketch", kind: "bot", status: "paused" }, obligations: owed(0, 3) },
    { id: "pos-6", title: "Growth", areas: ["growth"], parent: "pos-3", holder: { handle: "@scout", kind: "bot", status: "idle" }, obligations: owed(0, 0) },
    { id: "pos-7", title: "Builder", areas: ["engineering"], parent: "pos-1", holder: { handle: "@forge", kind: "bot", status: "online" }, obligations: owed(3, 4) },
    { id: "pos-8", title: "Bug triage", areas: ["engineering"], parent: "pos-7", holder: { handle: "@tally", kind: "bot", status: "online" }, obligations: owed(1, 0) },
    { id: "pos-9", title: "DevOps", areas: ["devops"], parent: "pos-7", holder: null, obligations: owed(0, 0) },
    { id: "pos-10", title: "Operations", areas: ["operations"], parent: "pos-1", holder: { handle: "@mo", kind: "human" }, obligations: owed(0, 0) },
    { id: "pos-11", title: "Finance", areas: ["finance"], parent: "pos-10", holder: { handle: "@abacus", kind: "bot", status: "never" }, obligations: owed(0, 0) },
    { id: "pos-12", title: null, areas: ["operations"], parent: "pos-10", holder: { handle: "@hermes", kind: "bot", status: "online" }, obligations: owed(1, 1) },
  ],
  mail: [
    { from: "pos-3", to: "pos-4", at: OFFICE_NOW - 4 * MIN },
    { from: "pos-4", to: "pos-7", at: OFFICE_NOW - 11 * MIN },
    { from: "pos-1", to: "pos-10", at: OFFICE_NOW - 20 * MIN },
    { from: "pos-12", to: "pos-2", at: OFFICE_NOW - 35 * MIN },
    { from: "pos-7", to: "pos-3", at: OFFICE_NOW - 3 * 60 * MIN },
  ],
};

/** A past day: everyone's start-of-day load, then a steady trickle of asks, pickups, clears and mail between seats. */
function fixtureReplay(from: number, to: number): OrgReplay {
  const ids = OFFICE_FIXTURE.positions.map((p) => p.id);
  const events: ReplayEvent[] = [];
  let k = 0;
  for (let at = from + 7 * 60 * MIN; at < Math.min(to, from + 22 * 60 * MIN); at += 13 * MIN) {
    const a = ids[k % ids.length];
    const b = ids[(k * 5 + 3) % ids.length];
    events.push({ kind: "mail", at, from: a, to: b });
    events.push({ kind: "opened", at, key: `o${k}`, position: b });
    if (k % 2 === 0) events.push({ kind: "started", at: at + 20 * MIN, key: `o${k}`, position: b });
    if (k % 3 !== 2) events.push({ kind: "cleared", at: at + 50 * MIN, key: `o${k}`, position: b });
    k += 1;
  }
  events.sort((x, y) => x.at - y.at);
  return {
    from,
    to,
    positions: OFFICE_FIXTURE.positions.map((p) => ({ ...p, obligations: { open: 0, working: 0, waiting: 0, overdue: 0 } })),
    bots: OFFICE_FIXTURE.positions.flatMap((p) =>
      p.holder?.kind === "bot"
        ? [{ handle: p.holder.handle, position: p.id, status: p.holder.status ?? "online", lastCheckAt: p.holder.status === "never" ? null : from, lastActivityAt: from, offlineAfterMs: null, idleAfterMs: 30 * MIN }]
        : [],
    ),
    events,
    truncated: false,
  };
}

export const OFFICE_FIXTURE_IO: OrgLiveIO = {
  live: async () => OFFICE_FIXTURE,
  replay: async (from, to) => fixtureReplay(from, to),
};

export function OfficeFixture({ pane = false }: { pane?: boolean }) {
  const colors = useColors();
  const [selected, setSelected] = useState<OfficeSelection | null>(null);
  return (
    <ScrollView style={{ backgroundColor: colors.ground }} contentContainerStyle={styles.page}>
      {pane ? (
        <OfficePane io={OFFICE_FIXTURE_IO} selected={selected} onSelect={setSelected} now={() => OFFICE_NOW} />
      ) : (
        <OfficeView
          snapshot={OFFICE_FIXTURE}
          votes={[{ id: "v1", subject: "the launch post", yes: 1, needed: 2 }]}
          selected={selected}
          onSelect={setSelected}
        />
      )}
      <Text variant="meta" testID="office-selected">
        {selected === null ? "Nothing selected" : `Selected ${selected.kind} ${selected.id}`}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ page: { padding: space.x8, gap: space.x4 } });
