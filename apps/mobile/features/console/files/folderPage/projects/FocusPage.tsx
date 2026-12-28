/**
 * The Projects page's Leads and Areas (Seyi, 2026-12-26: "I want to be able to laser focus into just 1 lead or 1 area",
 * after "I would show positions not names"): a page of every lead or area, and a page of one. Which one is
 * `useProjectFocus`; its head is `FocusHead`.
 *
 * - **All of them** is a list of positions (or areas), each with how much of it is urgent and how many projects it has.
 * - **One** is its projects alone, under P0, P1 and Later, with the places inside it as words over them. A place inside
 *   opens as a page of its own; "Other" is what no place inside has.
 * - A row says its assignee's position, except on a position's own page, where every row would say the same.
 * - Parked and finished projects are counted apart, at the foot, and shown there when asked for.
 */

import { useProjectActivity } from "./projectActivity";
import { ProjectWorkTable, type WorkRow } from "./ProjectWorkRow";
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { EmptyState } from "../../../../design/components/EmptyState";
import { GroupHeading, ListGroup, ListRow, ROW_FACE } from "../../../../design/components/ListRow";
import { SideScroll } from "../../../../design/components/SideScroll";
import type { StatusTone } from "../../../../design/components/StatusWords";
import { SwipeChoice } from "../../../../design/components/sketch/SwipeChoice";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { pointerType, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { HolderFace } from "../../../orgApp/HolderFace";
import { OwnerFace, type Face } from "../Glyphs";
import type { FolderItem } from "../model";
import { assigneeOf } from "../taskProps";
import { healthOf, projectName } from "./projectFilters";
import { byUrgencyGroups, urgentWords, type FocusPlace } from "./projectFocus";
import type { ProjectFocus } from "./useProjectFocus";

const ROW_WHO = 20;
/** Narrower than this, a row says its assignee under its name: a phone, and a list beside an open panel. */
const COLUMN_FROM = 820;

const countWords = (count: number) => (count === 1 ? "1 project" : `${count} projects`);

export interface FocusPageProps {
  readonly readWork?: import("../areas/useBotRunIO").BotRunIO["work"];
  readonly focus: ProjectFocus;
  readonly compact: boolean;
  /** The project open in the panel beside the list; null for none. */
  readonly openPath: string | null;
  readonly onOpen: (item: FolderItem) => void;
  /** The face of somebody who is on no position. */
  readonly faceOf: (name: string | undefined) => Face;
}

export function FocusPage(props: FocusPageProps) {
  const { focus, compact } = props;
  const styles = useThemedStyles(makeStyles);
  const [drawn, setDrawn] = useState(0);
  const columns = !compact && (drawn === 0 || drawn >= COLUMN_FROM);
  const here = focus.trail.at(-1);
  const at = focus.trail.map((place) => place.id);
  // "Other" is a pick on this page, not a place: another place starts from All.
  const where = [focus.view, ...at].join("\n");
  const [otherAt, setOtherAt] = useState<string | null>(null);
  const other = otherAt === where && here !== undefined && here.own.length > 0;
  const report = useProjectActivity(here ? (other ? here.own : here.items) : [], props.readWork);
  const rows = (items: readonly FolderItem[], saysWho: boolean) => (
    <ProjectWorkTable wide={columns} rows={items.map(item => ({...workRow(props, item, saysWho), ...report(item)}))} />
  );
  /** On a position's own page every row is that position's. */
  const saysWho = !(focus.view === "leads" && focus.trail.length > 1 && here?.inside.length === 0);
  return (
    <View style={styles.page} onLayout={(event) => setDrawn(Math.round(event.nativeEvent.layout.width))} testID="projects-focus">
      {here === undefined ? (
        focus.places.length === 0 ? (
          <EmptyState icon="folder" headline="No active projects" testID="projects-focus-empty" />
        ) : (
          <ListGroup>
            {focus.places.map((place) => (
              <ListRow
                key={place.id}
                title={place.label}
                sub={urgentWords(place.items)}
                side={countWords(place.items.length)}
                {...(focus.view === "areas" ? {} : { face: <HolderFace holder={place.position === null ? null : focus.holderOf(place.position)} size={ROW_FACE} /> })}
                onPress={() => focus.open([place.id])}
                testID="projects-focus-place"
              />
            ))}
          </ListGroup>
        )
      ) : (
        <>
          {here.inside.length === 0 ? null : (
            <SideScroll contentContainerStyle={compact ? styles.wordsTouch : styles.words} style={styles.scroll} testID="projects-focus-inside">
              <Word label="All" count={here.items.length} on={!other} onPress={() => setOtherAt(null)} />
              {here.inside.map((place: FocusPlace) => (
                <Word key={place.id} label={place.label} count={place.items.length} on={false} onPress={() => focus.open([...at, place.id])} />
              ))}
              {here.own.length === 0 ? null : <Word label="Other" count={here.own.length} on={other} onPress={() => setOtherAt(where)} />}
            </SideScroll>
          )}
          {byUrgencyGroups(other ? here.own : here.items).map((group) => (
            <Group key={group.key} label={group.label} count={group.items.length}>
              {rows(group.items, saysWho)}
            </Group>
          ))}
        </>
      )}
      <PutAway key={`${where}${other}`} parked={other ? focus.parked.own : focus.parked.items} finished={other ? focus.finished.own : focus.finished.items} rows={(items) => rows(items, saysWho)} />
    </View>
  );
}

function Word({ label, count, on, onPress }: { label: string; count: number; on: boolean; onPress: () => void }) {
  return <SwipeChoice label={`${label} ${count}`} on={on} onPress={onPress} accessibilityLabel={`${label}, ${countWords(count)}`} testID="projects-focus-word" />;
}

/** A priority's head, its count beside it and a rule under both, over its projects. */
function Group({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View testID="projects-focus-group">
      <View style={styles.head}>
        <GroupHeading>
          {label}
          <Text style={styles.count}>{`   ${count}`}</Text>
        </GroupHeading>
      </View>
      {children}
    </View>
  );
}

/** "2 parked" and "8 finished": quiet links that show those projects under them. */
function PutAway({ parked, finished, rows }: { parked: readonly FolderItem[]; finished: readonly FolderItem[]; rows: (items: readonly FolderItem[]) => ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const [shown, setShown] = useState<"parked" | "finished" | null>(null);
  const kinds = [
    { kind: "parked" as const, label: "Parked", items: parked },
    { kind: "finished" as const, label: "Finished", items: finished },
  ].filter(({ items }) => items.length > 0);
  if (kinds.length === 0) return null;
  const open = kinds.find(({ kind }) => kind === shown);
  return (
    <>
      <View style={styles.foot}>
        {kinds.map(({ kind, items }) => (
          <TextLink
            key={kind}
            label={kind === shown ? `Hide ${kind}` : `${items.length} ${kind}`}
            onPress={() => setShown(kind === shown ? null : kind)}
            testID={`projects-focus-${kind}`}
          />
        ))}
      </View>
      {open === undefined ? null : (
        <Group label={open.label} count={open.items.length}>
          {rows(open.items)}
        </Group>
      )}
    </>
  );
}

/** What a project's status says on its row: only what is out of the ordinary, since most are being worked on. A blocked one says why, as on the Board. */
function saidOf(item: FolderItem): { tone: StatusTone; words: string } | null {
  const word = item.status.trim().toLowerCase();
  if (word === "verifying") return { tone: "waiting", words: "Verifying" };
  return word === "blocked" || word === "stalled" ? { tone: "blocked", words: healthOf({ ...item, status: "stalled" }, 0).label } : null;
}

function workRow({ focus, compact, openPath, onOpen, faceOf }: FocusPageProps, item: FolderItem, saysWho: boolean): WorkRow {
  const assignee = assigneeOf(item.properties);
  const seat = assignee === undefined ? null : focus.seatOf(assignee);
  const face = seat !== null ? <HolderFace holder={focus.holderOf(seat)} size={ROW_WHO} /> :
    assignee ? <OwnerFace face={faceOf(assignee)} size={ROW_WHO} /> : null;
  return {
    item, name: projectName(item), face,
    ...(saysWho && seat !== null ? { position: focus.titleOf(seat) } : {}),
    status: saidOf(item), picked: !compact && openPath === item.path, onPress: () => onOpen(item),
  };
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { gap: space.x5 },
    // The words carry 6 of their own room for the highlighter; the first still starts on the title's line.
    scroll: { flexGrow: 0, marginLeft: -6 },
    words: { flexDirection: "row", alignItems: "center", gap: space.x4, paddingVertical: space.x1 },
    wordsTouch: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x1 },
    head: { borderBottomWidth: 1, borderBottomColor: colors.lineStrong, marginBottom: space.x1 },
    count: { fontSize: pointerType.meta, fontWeight: "400", color: colors.muted },
    foot: { flexDirection: "row", gap: space.x5 },
  });
