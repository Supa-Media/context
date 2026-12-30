import { useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { TrashView } from "../console/trash/TrashPage";
import type { TrashItem } from "../console/trash/trashCopy";
import { useColors } from "../design/theme";

/**
 * The Trash page, which the demo browser never reaches: it reads a signed-in
 * list. `/e2e-fixture?screen=trash`. Invented things only; Restore puts a row
 * back at once, and the last press is written at the foot for a browser check.
 * `&at=empty` draws the empty trash.
 */

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const item = (path: string, left: number, more: Partial<TrashItem> = {}): TrashItem => ({
  trash: `.trash/${path}`, path, kind: "file", at: NOW - (30 - left) * DAY, eraseAt: NOW + left * DAY - 60_000, byYou: true, byName: null, notes: 0, ...more,
});

const ITEMS = [
  item("projects/hiring/interview-notes.md", 2),
  item("projects/2026_Q4_board_budget_final_version_reviewed_by_the_whole_studio.md", 5, { byYou: false, byName: "Maximiliana Featherstonehaugh-Cholmondeley" }),
  item("projects/old-site", 6, { kind: "folder", notes: 12 }),
  item("shopping.md", 21, { byYou: false, byName: "Ana" }),
  item("areas/choir/rota", 28, { kind: "folder", notes: 1, byYou: false }),
];

export function TrashFixture({ empty = false }: { empty?: boolean }) {
  const colors = useColors();
  const compact = useWindowDimensions().width < 700;
  const [restored, setRestored] = useState<TrashItem[]>([]);
  const [last, setLast] = useState("");
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.noteSheet }} contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ flexGrow: 1, width: "100%", maxWidth: compact ? undefined : 640, alignSelf: "center", paddingHorizontal: compact ? 16 : 0 }}>
        <TrashView
          compact={compact}
          listing={{ keepDays: 30, items: empty ? [] : ITEMS, more: false }}
          restored={restored}
          restoring={null}
          now={NOW}
          onRestore={(each) => {
            setRestored((done) => [...done, each]);
            setLast(`restore ${each.path}`);
          }}
          onOpen={(path) => setLast(`open ${path}`)}
          onClose={() => setLast("close")}
        />
        <View testID="trash-last" aria-label={last} />
      </View>
    </ScrollView>
  );
}
