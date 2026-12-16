import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { OfficeView } from "../console/office/OfficeView";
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
const NOW = Date.parse("2026-12-16T15:00:00Z");
const MIN = 60 * 1000;

const owed = (working: number, waiting: number) => ({ open: working + waiting, working, waiting, overdue: 0 });

export const OFFICE_FIXTURE: OrgLiveSnapshot = {
  at: NOW,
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
    { from: "pos-3", to: "pos-4", at: NOW - 4 * MIN },
    { from: "pos-4", to: "pos-7", at: NOW - 11 * MIN },
    { from: "pos-1", to: "pos-10", at: NOW - 20 * MIN },
    { from: "pos-12", to: "pos-2", at: NOW - 35 * MIN },
    { from: "pos-7", to: "pos-3", at: NOW - 3 * 60 * MIN },
  ],
};

export function OfficeFixture() {
  const colors = useColors();
  const [selected, setSelected] = useState<OfficeSelection | null>(null);
  return (
    <ScrollView style={{ backgroundColor: colors.ground }} contentContainerStyle={styles.page}>
      <OfficeView
        snapshot={OFFICE_FIXTURE}
        votes={[{ id: "v1", subject: "the launch post", yes: 1, needed: 2 }]}
        selected={selected}
        onSelect={setSelected}
      />
      <Text variant="meta" testID="office-selected">
        {selected === null ? "Nothing selected" : `Selected ${selected.kind} ${selected.id}`}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({ page: { padding: space.x8, gap: space.x4 } });
