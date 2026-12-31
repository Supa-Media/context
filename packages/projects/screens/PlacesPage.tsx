/**
 * The Projects page's Leads and Areas (Seyi, 2026-12-26: "I want to be able to laser focus into just 1 lead or 1 area",
 * after "I would show positions not names"): a page of every lead or area, and a page of one. Which one is
 * `useProjectFocus`; its head is `PlaceHead`.
 *
 * - **All of them** is a list of positions (or areas), each with how much of it is urgent and how many projects it has.
 * - **One** is its projects alone, under P0, P1 and Later, with the places inside it as words over them. A place inside
 *   opens as a page of its own; "Other" is what no place inside has.
 * - A row says its assignee's position, except on a position's own page, where every row would say the same.
 * - Parked and finished projects are counted apart, at the foot, and shown there when asked for.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { EmptyState, ListGroup, ListRow, ROW_FACE, SideScroll, space, SwipeChoice, TextLink } from "@context/sdk/screens";
import { assigneeOf, type Face, type FolderItem, type ReadWork } from "@context/sdk/folder";
import { OwnerFace } from "@context/sdk/folder/parts";
import { useProjectActivity } from "./logic/projectActivity";
import { projectName } from "./logic/projectFilters";
import { byUrgencyGroups, urgentWords, type FocusPlace } from "./logic/projectFocus";
import type { ProjectFocus, PutAwayProjects } from "./logic/useProjectFocus";
import { unusualStatus, type WorkRow } from "./logic/workFacts";
import { WorkTable } from "./WorkTable";

const ASSIGNEE_FACE = 20;
const countWords = (count: number) => (count === 1 ? "1 project" : `${count} projects`);

export interface PlacesPageProps {
  readonly focus: ProjectFocus;
  readonly compact: boolean;
  /** The project open in the panel beside the list; null for none. */
  readonly openPath: string | null;
  readonly onOpen: (item: FolderItem) => void;
  /** The face of somebody who is on no position. */
  readonly faceOf: (name: string | undefined) => Face;
  /** What an assignee is working on; absent where the host can't say. */
  readonly work?: ReadWork;
}

export function PlacesPage(props: PlacesPageProps) {
  const { focus, compact } = props;
  const here = focus.trail.at(-1);
  const where = [focus.view, ...focus.trail.map((place) => place.id)].join("\n");
  // "Other" is a pick on this page, not a place: going to another place starts from All.
  const [otherAt, setOtherAt] = useState<string | null>(null);
  const other = otherAt === where && here !== undefined && here.own.length > 0;
  const shown = other ? "own" : "items";
  const active = here?.[shown] ?? [];
  // Read here rather than under the key below, so another place with the same assignees reads nothing again.
  const report = useProjectActivity(active, props.work);
  return (
    <View style={styles.page} testID="projects-focus">
      {here === undefined ? (
        <EveryPlace focus={focus} />
      ) : here.inside.length === 0 ? null : (
        <PlacesInside focus={focus} here={here} compact={compact} other={other} onOther={(on) => setOtherAt(on ? where : null)} />
      )}
      <Projects key={`${where}${other}`} {...props} active={active} shown={shown} report={report} />
    </View>
  );
}

function EveryPlace({ focus }: { focus: ProjectFocus }) {
  const { Face } = focus;
  if (focus.places.length === 0) return <EmptyState icon="folder" headline="No active projects" testID="projects-focus-empty" />;
  return (
    <ListGroup>
      {focus.places.map(({ id, label, position, items }) => (
        <ListRow
          key={id}
          title={label}
          sub={urgentWords(items)}
          side={countWords(items.length)}
          {...(focus.view === "areas" || Face === undefined ? {} : { face: <Face holder={position && focus.holderOf(position)} size={ROW_FACE} /> })}
          onPress={() => focus.open([id])}
          testID="projects-focus-place"
        />
      ))}
    </ListGroup>
  );
}

function PlacesInside({ focus, here, compact, other, onOther }: { focus: ProjectFocus; here: FocusPlace; compact: boolean; other: boolean; onOther: (on: boolean) => void }) {
  const at = focus.trail.map((place) => place.id);
  return (
    <SideScroll contentContainerStyle={compact ? styles.wordsTouch : styles.words} style={styles.scroll} testID="projects-focus-inside">
      <Word label="All" count={here.items.length} on={!other} onPress={() => onOther(false)} />
      {here.inside.map(({ id, label, items }) => (
        <Word key={id} label={label} count={items.length} on={false} onPress={() => focus.open([...at, id])} />
      ))}
      {here.own.length === 0 ? null : <Word label="Other" count={here.own.length} on={other} onPress={() => onOther(true)} />}
    </SideScroll>
  );
}

function Word({ label, count, on, onPress }: { label: string; count: number; on: boolean; onPress: () => void }) {
  return <SwipeChoice label={`${label} ${count}`} on={on} onPress={onPress} accessibilityLabel={`${label}, ${countWords(count)}`} testID="projects-focus-word" />;
}

/** The projects of the place looked at, in one table with whichever of the parked or finished ones are asked for, so they sort and scroll as one. */
function Projects({ focus, compact, openPath, onOpen, faceOf, active, shown, report }: PlacesPageProps & {
  active: readonly FolderItem[];
  shown: keyof PutAwayProjects;
  report: ReturnType<typeof useProjectActivity>;
}) {
  const here = focus.trail.at(-1);
  const [open, setOpen] = useState<string | null>(null);
  const away = [
    { kind: "parked", label: "Parked", items: focus.parked[shown] },
    { kind: "finished", label: "Finished", items: focus.finished[shown] },
  ].filter(({ items }) => items.length > 0);

  // On a position's own page every row is that position's.
  const sameSeat = focus.view === "leads" && focus.trail.length > 1 && here?.inside.length === 0;
  const rowOf = (item: FolderItem): WorkRow => {
    const assignee = assigneeOf(item.properties);
    const seat = assignee === undefined ? null : focus.seatOf(assignee);
    const { Face } = focus;
    return {
      item,
      name: projectName(item),
      face:
        seat !== null && Face !== undefined ? (
          <Face holder={focus.holderOf(seat)} size={ASSIGNEE_FACE} />
        ) : assignee ? (
          <OwnerFace face={faceOf(assignee)} size={ASSIGNEE_FACE} />
        ) : null,
      ...(seat === null || sameSeat ? {} : { position: focus.titleOf(seat) }),
      status: unusualStatus(item),
      picked: !compact && openPath === item.path,
      onPress: () => onOpen(item),
      ...report(item),
    };
  };

  const groups = [...byUrgencyGroups(active), ...away.filter(({ kind }) => kind === open)];
  return (
    <>
      {groups.length === 0 ? null : <WorkTable compact={compact} groups={groups.map(({ label, items }) => ({ label, rows: items.map(rowOf) }))} />}
      {away.length === 0 ? null : (
        <View style={styles.foot}>
          {away.map(({ kind, items }) => (
            <TextLink
              key={kind}
              label={kind === open ? `Hide ${kind}` : `${items.length} ${kind}`}
              onPress={() => setOpen(kind === open ? null : kind)}
              testID={`projects-focus-${kind}`}
            />
          ))}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.x5 },
  // The words carry 6 of their own room for the highlighter; the first still starts on the title's line.
  scroll: { flexGrow: 0, marginLeft: -6 },
  words: { flexDirection: "row", alignItems: "center", gap: space.x4, paddingVertical: space.x1 },
  wordsTouch: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x1 },
  foot: { flexDirection: "row", gap: space.x5 },
});
