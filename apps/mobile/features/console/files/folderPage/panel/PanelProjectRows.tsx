/**
 * A project's own rows in the side panel with the Projects redesign on (the
 * plan, step 10, 2026-12-05): its priority, its percent and its area, in the
 * same grid as the task's values (`PanelProperties.tsx`).
 *
 * - **Priority**: the current priority as plain words (P0 to P4, or None) that
 *   open the panel's priority menu, the same menu the task row uses.
 *   Not a row of choices.
 * - **Updated**: when the project last changed.
 * - **Area**: the area the project serves, picked as the page picks it.
 *
 * A member sees the three as words, with nothing to press.
 *
 * As the approved mock draws the panel (Dev2, 2026-12-06): an "Updated" row
 * says "today · 2026-12-04". What only the app knows of a project, its health, steps and links, it draws itself
 * (`FolderAppViews.panel`).
 */

import { StyleSheet } from "react-native";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { FolderItem } from "../model";
import { NEW_FRONT_NOTE } from "../model";
import { PropertyValue } from "../PropertyValue";
import { daysAgo, priorityOf, priorityWord } from "../taskProps";
import { textOf } from "../items";
import type { Anchor } from "../tasks/QuickAddParts";
import { Row, Value } from "./PanelRow";

/** What the rows need of the page: the folder's projects and the areas. */
export interface PanelProjectWrites {
  /** Every project in the folder (the Backlog folder left out). */
  readonly items: readonly FolderItem[];
  /** The areas the project can serve (`useAreaChoices`); absent where there are none to offer. */
  readonly area?: { readonly choices: readonly string[]; readonly named: (folder: string) => string };
  /** The Projects folder's own front matter, for the app's part of the panel. */
  readonly settings?: FolderItem["properties"];
}

export function PanelProjectRows({
  item,
  write,
  projects,
  now,
  show = "all",
  onPriority,
}: {
  /**
   * Which rows: every one ("all"); or, in the mock's order, the priority ("priority"), Done and Updated ("done"),
   * and what the mock leaves out, under the panel's More ("more": Area).
   */
  show?: "all" | "priority" | "done" | "more";
  /** Opens the panel's priority menu from the priority's words; absent, the words are only drawn. */
  onPriority?: (anchor: Anchor) => void;
  item: FolderItem;
  /** Null for somebody who may not write: the rows are then words. */
  write: ((key: string, value: string | null) => void) | null;
  projects: PanelProjectWrites;
  now: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const priority = priorityOf(item.properties);
  const area = textOf(item.properties, "area");
  const priorityWords = priorityWord(priority);
  const priorityRow = (
    <Row label="Priority" testID="task-panel-project-priority">
      {write === null || onPriority === undefined ? (
        <Text variant="tree" style={priority === null ? styles.muted : styles.value}>
          {priorityWords}
        </Text>
      ) : (
        <Value editable onOpen={onPriority} label={`Change priority, ${priorityWords}`} testID="task-panel-priority-button">
          <Text variant="tree" style={priority === null ? styles.muted : styles.value}>
            {priorityWords}
          </Text>
        </Value>
      )}
    </Row>
  );
  const doneRows = (
    <>
      {item.updatedAt === null ? null : (
        <Row label="Updated" testID="task-panel-updated">
          <Text variant="tree" style={styles.value}>
            {`${daysAgo(item.updatedAt, now)} · ${isoDay(item.updatedAt)}`}
          </Text>
        </Row>
      )}
    </>
  );
  const areaRow = (
    <>
      {projects.area === undefined ? null : (
        <Row label="Area" testID="task-panel-area">
          <PropertyValue
            property="area"
            value={area}
            choices={projects.area.choices}
            named={projects.area.named}
            unsetLabel={write === null ? undefined : "Set area"}
            savesTo={item.creates ? NEW_FRONT_NOTE : null}
            onChoose={write === null ? null : (next) => write("area", next)}
            style={styles.value}
            testID="task-panel-area-button"
          />
        </Row>
      )}
    </>
  );
  return (
    <>
      {show === "all" || show === "priority" ? priorityRow : null}
      {show === "all" || show === "done" ? doneRows : null}
      {show === "all" || show === "more" ? areaRow : null}
    </>
  );
}

/** The local day a time falls on, as 2026-12-04. */
function isoDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    value: { color: colors.text },
    muted: { color: colors.chromeMuted },
  });
