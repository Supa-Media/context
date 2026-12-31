/**
 * A project on the Projects List: a row of the table (`FolderRow`, called by its short name), or a phone's `ListRow` with
 * where it stands under the name. It is what a drag lifts, and a place to drop another.
 *
 * It says where the project stands in words, never with a mark, a bar or a percent (the approved mock, 2026-12-09): its
 * status in priority grouping, so Verifying and Finished show without changing the group (Steve Jobs, 2026-12-19), the
 * open steps of its own `lifecycle.csv`, and its health.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { ListRow, StatusWords, Text, useThemedStyles, type Anchor, type Colors } from "@context/sdk/screens";
import { assigneeOf, baseName, ownerLabel, ownersOf, priorityOf, priorityWord, type Face, type FileEntry, type FolderItem, type FolderListSource, type OwnerWords } from "@context/sdk/folder";
import { FolderRow, useCardDrag, useColumnDrop } from "@context/sdk/folder/parts";
import { useCardLifecycle, type CardLifecycle } from "./logic/cardLifecycle";
import { healthWordsOf } from "./logic/healthWords";
import { currentSteps, projectPause } from "./logic/lifecycle";
import { formatStatusLabel, projectName } from "./logic/projectFilters";
import { MID_NAME_MIN, STATUS_MAX, type ListDensity } from "./logic/projectList";
import type { PrWritten } from "./logic/prState";
import { ListCells, PullRequests } from "./ListCells";

/** What every row of the List shares. */
export interface ListRowsProps {
  readonly now: number;
  readonly density: ListDensity;
  /** Whether the groups are priorities: their heads then say each row's, and the row says its status. */
  readonly byPriority: boolean;
  readonly canDrop: boolean;
  readonly owners: OwnerWords | undefined;
  readonly faceOf: ((owner: string) => Face) | undefined;
  /** Where each project's lifecycle.csv is read; without it a row says no steps. */
  readonly lifecycleSource: FolderListSource | undefined;
  readonly repos: readonly string[] | undefined;
  /** The pull requests sheet by project id, so a row counts what its panel lists. */
  readonly sheet: ReadonlyMap<string, readonly PrWritten[]> | undefined;
  readonly onOpen: (item: FolderItem) => void;
  /** Its pull requests pressed, at that point of the window. */
  readonly onPulls: (item: FolderItem, refs: PrWritten[], anchor: Anchor) => void;
}

interface ListProjectProps extends ListRowsProps {
  readonly item: FolderItem;
  /** Its row in the folder's listing; none for a note read ahead of the listing. */
  readonly row: FileEntry | undefined;
  readonly done: boolean;
  /** Open in the panel beside the List. */
  readonly open: boolean;
  /** Another project let go of on this row, by its path. */
  readonly onDrop: (path: string) => void;
}

export function ListProject(props: ListProjectProps) {
  const { item, row = listedAs(item), now, density, byPriority, canDrop, owners, faceOf, lifecycleSource, done, open, onOpen } = props;
  const styles = useThemedStyles(makeStyles);
  const [lifted, setLifted] = useState(false);
  const drag = useCardDrag({ path: item.path, enabled: canDrop, onStart: () => setLifted(true), onEnd: () => setLifted(false) });
  const drop = useColumnDrop({ enabled: canDrop, onOver: () => undefined, onDrop: props.onDrop });

  const lifecycle = useCardLifecycle(lifecycleSource, item.path, item.kind);
  const health = healthWordsOf(item, now, done, lifecycleSource, lifecycle);
  const name = projectName(item);
  const status = byPriority ? formatStatusLabel(item.status) : "";
  const cells = <ListCells item={item} density={density} done={done} health={health} faceOf={faceOf} owners={owners} />;

  // Said whole, since the row is one button: where it stands, whose it is and whose turn it is.
  const [owner] = ownersOf(item.properties);
  const assignee = assigneeOf(item.properties);
  const spoken = [
    name,
    status,
    done && status !== "" ? "" : health.words,
    owner === undefined ? "" : ownerLabel(owners, owner),
    assignee === undefined ? "" : `assigned to ${ownerLabel(owners, assignee)}`,
  ]
    .filter((words) => words !== "")
    .join(", ");

  const phone = density === "narrow";
  const steps = lifecycleSource === undefined ? null : openSteps(lifecycle, item.status);
  return (
    <View ref={drag as never} style={lifted && styles.lifted} testID={open ? "projects-row-open" : "projects-row"}>
      <View ref={drop as never} style={!phone && styles.ruled}>
        {phone ? (
          <ListRow
            icon={row.kind === "folder" ? "folder" : "file"}
            title={name}
            sub={
              <StatusWords tone={health.tone} variant="treeMeta" numberOfLines={1} testID="projects-health">
                {status === "" ? (
                  health.words
                ) : (
                  <>
                    {done ? "" : `${health.words} · `}
                    <Text variant="meta" testID="projects-status">
                      {status}
                    </Text>
                  </>
                )}
              </StatusWords>
            }
            side={cells}
            picked={open}
            label={spoken}
            onPress={() => onOpen(item)}
            testID="folder-row"
          />
        ) : (
          <FolderRow
            row={row}
            title={name}
            // Kept for a project with no steps yet, so its name doesn't move when they arrive.
            {...(status === "" && lifecycleSource === undefined
              ? {}
              : {
                  titleAfter: (
                    <>
                      {status === "" ? null : (
                        <Text variant="meta" style={styles.status} numberOfLines={1} testID="projects-status">
                          {status}
                        </Text>
                      )}
                      {steps === null ? null : (
                        <Text variant="meta" style={styles.steps} numberOfLines={1} testID="projects-row-step">
                          {steps}
                        </Text>
                      )}
                    </>
                  ),
                })}
            lead={byPriority ? null : <Urgent item={item} />}
            glyph={null}
            trail={cells}
            here={open}
            {...(density === "mid" ? { nameMinWidth: MID_NAME_MIN } : {})}
            spoken={spoken}
            onSelect={() => onOpen(item)}
          />
        )}
        {density === "wide" ? <PullRequests item={item} repos={props.repos} sheet={props.sheet} onPress={(refs, anchor) => props.onPulls(item, refs, anchor)} /> : null}
      </View>
    </View>
  );
}

/** P0 or P1 before the name, the priorities that matter; the cell keeps its room for the rest. */
function Urgent({ item }: { item: FolderItem }) {
  const styles = useThemedStyles(makeStyles);
  const priority = priorityOf(item.properties);
  const words = priority === 0 || priority === 1 ? priorityWord(priority) : "";
  return (
    <Text variant="meta" style={[styles.priority, priority === 0 && styles.top]} {...(words === "" ? {} : { accessibilityLabel: words })} testID="projects-priority">
      {words}
    </Text>
  );
}

/**
 * The open steps of the project's own lifecycle by name, side-by-side ones joined; null when there are none to say. A
 * folder's steps above it mean the project has not started. The health words beside them say why a step waits.
 */
function openSteps(lifecycle: CardLifecycle | null, status: string): string | null {
  const open = lifecycle?.own ? currentSteps(lifecycle.steps) : [];
  return open.length === 0 && projectPause(status) === null ? null : open.map(({ step }) => step).join(" + ");
}

/** The listing's row for a project whose note was read before the listing held it. */
function listedAs({ kind, path }: FolderItem): FileEntry {
  return { kind: kind === "folder" ? "folder" : "file", path, name: baseName(path), visibility: "team", inherited: "team", exception: false, readOnly: false };
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    lifted: { opacity: 0.4 },
    // The line between two rows of a table.
    ruled: { borderBottomWidth: 1, borderBottomColor: colors.line },
    priority: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    top: { color: colors.text, fontWeight: "600" },
    // Always whole: beside a long name the steps go first, then the name is cut, and never this (A-H27). Up to a width no
    // usual status reaches: a sentence written as a status ends in "…" and leaves the name its room (A-P40).
    status: { color: colors.chromeMuted, flexShrink: 0, maxWidth: STATUS_MAX },
    // They take what the name leaves and no more (Mock Verifier, #529), and ask for no width of their own, since the name
    // can shrink and would lose a letter to them. At full width they once ran under the health words (Seyi, 2026-12-23).
    steps: { color: colors.chromeMuted, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  });
