import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { OfficePane } from "../../../../../packages/organization/screens/office/OfficePane";
import { easternClock, OfficeView } from "../../../../../packages/organization/screens/office/OfficeView";
import type { OrgReplay, ReplayEvent } from "../../../../../packages/organization/screens/office/officeReplay";
import type { OrgLiveIO } from "../../../../../packages/organization/screens/office/useOrgLiveIO";
import type { OfficeSelection, OrgLiveSnapshot, OrgLiveStatus } from "../../../../../packages/organization/screens/office/officeModel";
import { Text } from "../../design/components/Text";
import { useColors } from "../../design/theme";
import { space } from "../../design/tokens";

/**
 * `screen=office`: the live office on an invented organization shaped like the live org read
 * (`/files/org-live`) and as big as a real one: three people (kept by account id, named by the members), a
 * top seat with an assistant beside it, three branches, a bot holding two seats, a paused, an idle, an offline
 * and a never-started bot, a vacant seat, asks waiting and recent mail. A press shows what it selected under the
 * office; nothing here reaches a gateway. Every name and id is invented.
 */
export const OFFICE_NOW = Date.parse("2026-12-16T15:00:00Z");
const MIN = 60 * 1000;

const owed = (working: number, waiting: number, closed7d?: number) => ({ open: working + waiting, working, waiting, overdue: 0, ...(closed7d === undefined ? {} : { closed7d }) });
const ADA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1";
const LIN = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2";
const JO = "ccccccccccccccccccccccccccccccc3";
/** The members' handles for the fixture's people. */
export const OFFICE_PEOPLE: ReadonlyMap<string, string> = new Map([
  [ADA, "@ada"],
  [LIN, "@lin"],
  [JO, "@jo"],
]);
export const OFFICE_PLACE = { name: "Acme Works", handle: "@acme" };

type Seat = OrgLiveSnapshot["positions"][number];
const human = (id: string, title: string, parent: string | null, actor: string, areas: string[], o = owed(0, 0)): Seat => ({ id, title, areas, parent, holder: { handle: actor, kind: "human" }, obligations: o });
const bot = (id: string, title: string, parent: string, handle: string, name: string, status: OrgLiveStatus, areas: string[], o = owed(0, 0)): Seat => ({
  id,
  title,
  areas,
  parent,
  holder: { handle, kind: "bot", status, name },
  obligations: o,
});

export const OFFICE_FIXTURE: OrgLiveSnapshot = {
  at: OFFICE_NOW,
  positions: [
    human("pos-1", "Company lead", null, ADA, ["company"], owed(0, 2)),
    { ...bot("pos-2", "Executive assistant to @ada", "pos-1", "ledger", "Ledger", "online", ["company"], owed(1, 9, 40)), assists: ["pos-1"] },
    bot("pos-3", "CTO", "pos-1", "forge", "Forge", "online", ["architecture"], owed(1, 2, 30)),
    bot("pos-4", "DevOps lead", "pos-3", "tally", "Tally", "online", ["devops"], owed(1, 6, 60)),
    bot("pos-5", "Developer experience", "pos-3", "tally", "Tally", "online", ["devops"]),
    bot("pos-6", "Software engineer", "pos-3", "anvil", "Anvil", "online", ["engineering"], owed(2, 14, 20)),
    bot("pos-7", "Quality engineer", "pos-3", "sieve", "Sieve", "offline", ["engineering"], owed(0, 4, 2)),
    human("pos-8", "Evaluations lead", "pos-3", JO, ["engineering"]),
    human("pos-9", "Product & Growth", "pos-1", LIN, ["product", "growth"], owed(0, 1)),
    { ...bot("pos-10", "Executive assistant to @lin", "pos-9", "pilot", "Pilot", "online", ["product"], owed(0, 3, 50)), assists: ["pos-9"] },
    bot("pos-11", "Product lead", "pos-9", "quill", "Quill", "online", ["product"], owed(2, 7, 45)),
    bot("pos-12", "Designer", "pos-11", "sketch", "Sketch", "online", ["design"], owed(0, 2, 12)),
    bot("pos-13", "Growth lead", "pos-9", "scout", "Scout", "paused", ["growth"]),
    bot("pos-14", "Discovery lead", "pos-13", "lumen", "Lumen", "idle", ["growth"]),
    bot("pos-15", "Socials one", "pos-13", "echo", "Echo", "paused", ["growth"]),
    bot("pos-16", "Socials two", "pos-13", "chime", "Chime", "paused", ["growth"]),
    { id: "pos-17", title: "Socials three", areas: ["growth"], parent: "pos-13", holder: null, obligations: owed(0, 0) },
    bot("pos-18", "Operations lead", "pos-1", "hermes", "Hermes", "online", ["operations"], owed(0, 1, 8)),
    bot("pos-19", "Finance lead", "pos-18", "abacus", "Abacus", "online", ["finance"]),
    bot("pos-20", "Filings lead", "pos-18", "ledger", "Ledger", "online", ["operations"]),
    bot("pos-21", "Metric health", "pos-18", "pulse", "Pulse", "online", ["operations"], owed(0, 3, 4)),
    bot("pos-22", "People operations", "pos-18", "harbor", "Harbor", "never", ["people"]),
  ],
  bots: [{ handle: "anvil", name: "Anvil", status: "online", owed: 18 }],
  mail: [
    { from: "pos-9", to: "pos-11", at: OFFICE_NOW - 4 * MIN },
    { from: "pos-11", to: "pos-6", at: OFFICE_NOW - 11 * MIN },
    { from: "pos-2", to: "pos-4", at: OFFICE_NOW - 20 * MIN },
    { from: "pos-4", to: "pos-6", at: OFFICE_NOW - 35 * MIN },
    { from: "pos-6", to: "pos-2", at: OFFICE_NOW - 50 * MIN },
    { from: "pos-18", to: "pos-21", at: OFFICE_NOW - 70 * MIN },
    { from: "pos-12", to: "pos-11", at: OFFICE_NOW - 90 * MIN },
    { from: "pos-10", to: "pos-11", at: OFFICE_NOW - 2 * 60 * MIN },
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
    bots: [...new Map(OFFICE_FIXTURE.positions.flatMap((p) => (p.holder?.kind === "bot" ? [[p.holder.handle, p] as const] : []))).values()].map((p) => ({
      handle: p.holder!.handle,
      position: p.id,
      status: p.holder!.status ?? "online",
      lastCheckAt: p.holder!.status === "never" ? null : from,
      lastActivityAt: from,
      offlineAfterMs: null,
      idleAfterMs: 30 * MIN,
    })),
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
        <OfficePane io={OFFICE_FIXTURE_IO} selected={selected} onSelect={setSelected} now={() => OFFICE_NOW} people={OFFICE_PEOPLE} place={OFFICE_PLACE} />
      ) : (
        <OfficeView
          snapshot={OFFICE_FIXTURE}
          people={OFFICE_PEOPLE}
          place={OFFICE_PLACE}
          heading={{ label: "The real org", clock: easternClock(OFFICE_NOW), line: "Live from @acme, read again every minute. Times are Eastern. Press anyone to open their settings." }}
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
