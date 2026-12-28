import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ListRow, RowFact } from "../../../../design/components/ListRow";
import { StatusWords, type StatusTone } from "../../../../design/components/StatusWords";
import { space } from "../../../../design/tokens";
import type { FolderItem } from "../model";
import { assigneeOf } from "../taskProps";

export function workSummary(item: FolderItem) {
  const { properties: p, projectWork: work } = item;
  const estimate = String(p.size || p.estimate || "").trim();
  const size = /^(?:\d+\s*[x×]\s*)?(?:XS|S|M|L|XL|XXL)\b/i.exec(estimate)?.[0];
  const d = work?.diagnosis;
  const progress = d && d.percent !== null && d.remaining !== null && d.total
    ? (d.percent === 0 && d.total > d.remaining ? "<1" : d.percent) + "% verified · " + (d.total - d.remaining) + " of " + d.total + " estimated min"
    : "Progress unavailable";
  const effort = (size ? "Size " + size.toUpperCase() : "Size unset") + " · " + progress;
  const stage = work?.stage || (/^(done|finished|closed|completed)$/i.test(item.status) ? "Finished" : "Unavailable");
  const assignee = assigneeOf(p);
  const assigned = assignee ? "Assignee " + assignee : "Not assigned";
  const owner = "Owner " + (String(p.owner ?? "").trim() || "unset");
  return { stage: "Stage · " + stage, effort, assigned, owner };
}

interface Props {
  item: FolderItem;
  name: string;
  position?: string;
  face?: ReactNode;
  columns: boolean;
  status: { tone: StatusTone; words: string } | null;
  picked: boolean;
  onPress: () => void;
}

/** Same data on narrow rows, with the people below the work instead of beside it. */
export function ProjectWorkRow({ item, name, position, face, columns, status, picked, onPress }: Props) {
  const { stage, effort, assigned, owner } = workSummary(item);
  const person = position ? assigned + " · " + position : assigned;
  const people = (
    <View style={[styles.people, columns && styles.column]}>
      {face}
      <View style={styles.names}>
        <RowFact wrap>{person}</RowFact>
        <RowFact wrap>{owner}</RowFact>
      </View>
    </View>
  );
  return (
    <ListRow
      title={name}
      label={[name, status?.words, stage, effort, person, owner].filter(Boolean).join(", ")}
      sub={
        <>
          <RowFact wrap>{effort}</RowFact>
          <RowFact wrap>{stage}</RowFact>
          {status && <StatusWords tone={status.tone} variant="meta">{status.words}</StatusWords>}
          {!columns && people}
        </>
      }
      side={columns ? people : null}
      picked={picked}
      onPress={onPress}
      testID="projects-focus-row"
    />
  );
}

const styles = StyleSheet.create({
  people: { flexDirection: "row", alignItems: "flex-start", gap: space.x2 },
  column: { width: 270, maxWidth: "100%" },
  names: { flexShrink: 1, minWidth: 0, gap: 1 },
});
