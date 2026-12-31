import { Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { Menu } from "../../../../design/components/Menu";
import { Text } from "../../../../design/components/Text";
import { pointerType, space, touchType } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { MenuItem } from "../../menuItem";
import type { FolderListSource } from "../../listBlock/model";
import { groupWordsTone, type StatusTone } from "../../folderPage/StatusPill";
import { OwnerPicker } from "../../folderPage/OwnerPicker";
import { groupOfStatus, statusMenu, type StatusList } from "../../folderPage/statuses";
import { ESTIMATES, ESTIMATE_HINTS, priorityWord, type Priority } from "../../folderPage/taskProps";
import { DuePanel, TagPanel } from "../../folderPage/tasks/QuickAddParts";
import { useFocusBack } from "../../folderPage/tasks/usePanelBox";
import { DUE_PRESET_LABELS, PRIORITIES, duePreset, type DuePreset } from "../../folderPage/tasks/taskWords";
import { PROPERTY_CHIP_STYLE, PropertyChip, type Anchor } from "./PropertyChip";
import {
  CHIP_NAMES,
  chipWrite,
  isFresh,
  noteChips,
  statusLabel,
  withOwner,
  withTag,
  type ChipKey,
  type NoteChips,
  type SetChip,
} from "./chipModel";
import type { PropertyRow } from "../propertyEdit";
import type { SetProperty } from "../PropertyFields";
import { Properties } from "../Properties";
import { LastChangeLine } from "./LastChangeLine";
import type { LastChange } from "./placement";
import { useStatusList } from "./useStatusList";
import { useNoteLine } from "../../../phoneShell/noteLine";
import { TextLink } from "../../../../design/components/TextLink";
import { NoteResume } from "../../../../meetings/page/noteRecording";
import { useOptionalConsoleData } from "../../../ConsoleDataContext";
import { useMeetingsOn } from "../../../plugins/meetingsOn";
import { noteFacts } from "../../../../meetings/page/meetingFacts";

const NO_CHIPS: NoteChips = { set: [], unset: [], more: [] };

/** The value each box is for, or what else opened it: that has the focus again when the box closes. */
const OPENERS = { tags: ["note-chip-tags", "note-chip-more", "note-properties"], due: ["note-chip-due", "note-chip-more", "note-properties"] };

/** The whole note changed by `change`; why not, or null once it is in the draft. */
export type ChipEdit = (change: (current: string) => { text: string } | { error: string }) => string | null;

type Open =
  | { kind: "menu"; items: MenuItem<string>[]; title: string; anchor: Anchor | undefined }
  | { kind: "owner"; anchor: Anchor | null }
  | { kind: "tags" }
  | { kind: "due" };

/**
 * The one line under a note's name that says what it is: owner, day, status,
 * then how many more it carries (UI guide 12, "Details"; Quiet, approved by the
 * owner on 2026-12-22). It replaced two things that said the same: a folded
 * "N properties" row over the note and a row of drawn chips under its name.
 *
 * Each value opens its own list, with a way to take it off. "N more" opens
 * every property as rows in place of the line (`Properties`), where any of
 * them can be typed. A pick is one front matter line written through the
 * editor's own `onChange` (`ChipEdit`), so it saves, merges and undoes like
 * typing; a note with no front matter gets a block on the first pick.
 *
 * **"Add a property"** shows on a new note under a pointer, and otherwise only
 * while the pointer is over the name or this line (`revealed`), so a note that
 * is being read is not trailed by a control. A phone has no hover and does not
 * draw it: ••• → Add property is the way in (`addPropertyAsk.ts`).
 *
 * The line keeps its height when it is empty, so nothing below it moves when
 * the control, or who changed the note last, appears. On a note just made on a
 * phone neither can, and the height was a hole between the title and the first
 * line (M10, SUPA-343): there the empty line is not drawn (`keepsRoom`).
 *
 * **A meeting's note** says what its own page said, when, how long and who
 * (the mock approved on 2026-12-27), in place of the recorder's dozen
 * properties. A computer offers those while the pointer is over the line, and a
 * phone from ••• → Add property.
 *
 * A reader who may not edit sees the values and nothing to press but "N more".
 */
export function PropertyChips({
  text,
  path,
  now,
  edit,
  source,
  touch,
  revealed,
  offers,
  keepsRoom = true,
  room,
  rows,
  onSet,
  addAsked,
  lastChange,
}: {
  text: string;
  path: string;
  now: number;
  /** Undefined where the note can't be changed here. */
  edit: ChipEdit | undefined;
  /** Where the folder's statuses and the workspace's people are read. */
  source: FolderListSource | undefined;
  /** No hover: a phone, or the native app. */
  touch: boolean;
  /** The pointer is over the name or the chips. */
  revealed: boolean;
  /** Whether this note's common properties are read out here at all (`chipsFit`). */
  offers: boolean;
  /** Every property in the front matter, for the count and the opened rows. */
  rows: PropertyRow[];
  /** Changes any property by name; undefined where the note can't be changed. */
  onSet?: SetProperty;
  /** Whether an empty line keeps its height; see `ChipsPlacementProps`. */
  keepsRoom?: boolean;
  /** The space round the line, where the placement has no box of its own to give it (native). */
  room?: ViewStyle;
  /** Bumped by ••• → Add property: open the rows on a new one. `0` is never asked. */
  addAsked: number;
  /** Who changed the note last, when it was not the reader's own hand. */
  lastChange?: LastChange | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const statuses = useStatusList(path, source);
  const look = PROPERTY_CHIP_STYLE;
  const [open, setOpen] = useState<Open | null>(null);
  useFocusBack(open?.kind === "tags" || open?.kind === "due" ? open.kind : null, OPENERS);
  const [problem, setProblem] = useState<string | null>(null);
  const [asks, setAsks] = useState(0);
  const [expanded, setExpanded] = useState(addAsked > 0);
  useEffect(() => {
    if (addAsked > 0) setExpanded(true);
  }, [addAsked]);
  const other = () => {
    setAsks((count) => count + 1);
    setExpanded(true);
  };
  const chips = offers ? noteChips(text, now) : NO_CHIPS;
  const fresh = isFresh(text);
  const writable = edit !== undefined;

  const write = (key: ChipKey, value: string | readonly string[] | null) => {
    if (edit === undefined) return;
    setProblem(edit((current) => chipWrite(current, key, value)));
  };
  const writeWith = (key: ChipKey, value: (current: string) => string | readonly string[] | null) => {
    if (edit === undefined) return;
    setProblem(edit((current) => chipWrite(current, key, value(current))));
  };

  const choose = (key: ChipKey, anchor: Anchor | undefined) => {
    setProblem(null);
    if (key === "owner") {
      if (source?.searchOwners === undefined) {
        setProblem("People can’t be looked up here.");
        return;
      }
      setOpen({ kind: "owner", anchor: anchor ?? null });
    } else if (key === "tags") setOpen({ kind: "tags" });
    else setOpen({ kind: "menu", items: valueItems(key, chips.set, statuses, now), title: CHIP_NAMES[key], anchor });
  };

  const moreItems = (keys: readonly ChipKey[]): MenuItem<string>[] => [
    ...keys.map((key) =>
      key === "owner" || key === "tags"
        ? { id: `open:${key}`, label: CHIP_NAMES[key] }
        : { id: `open:${key}`, label: CHIP_NAMES[key], items: valueItems(key, chips.set, statuses, now) },
    ),
    ...(onSet === undefined ? [] : [{ id: "other", label: "Other property…", separatorBefore: keys.length > 0 }]),
  ];

  const select = (id: string, anchor: Anchor | undefined) => {
    setOpen(null);
    const [verb, key, ...rest] = id.split(":");
    const value = rest.join(":");
    if (verb === "other") other();
    else if (verb === "open") choose(key as ChipKey, anchor);
    else if (verb === "clear") write(key as ChipKey, null);
    else if (verb === "pick") setOpen({ kind: "due" });
    else if (verb === "preset") write("due", duePreset(value as DuePreset, new Date(now)));
    else if (verb === "set") write(key as ChipKey, value);
  };

  // The phone shell says where the note is kept and when it changed; who changed it, when it says that, is the better half.
  const placed = useNoteLine();
  const place = !touch || placed === null ? "" : lastChange == null ? placed : placed.split(" · ")[0]!;
  const shown = chips.set.slice(0, SHOWN);
  const rest = rows.filter((row) => !shown.some((chip) => chip.key === row.key)).length;
  const addable = writable && offers && !touch;
  const showAdd = addable && (fresh || revealed || open !== null);
  const facts = noteFacts(text, now);
  // Meetings off: its note is a file like any other, and nothing starts recording from it.
  const meetingsOn = useMeetingsOn(useOptionalConsoleData());
  const offered = useContext(NoteResume);
  const resume = meetingsOn ? offered : null;
  const lastHidden = facts === null ? addable && !showAdd : !touch && !revealed;
  const carryOn = resume === null ? [] : ["link" in resume ? <Fragment key="resume">{resume.link}</Fragment> : resume.writing
    ? <Text key="writing" style={styles.place} testID="meeting-writing">Writing the summary…</Text>
    : <TextLink key="resume" label="Resume" accessibilityLabel="Resume recording this meeting" onPress={resume.onResume} testID="meeting-resume" />];
  const resumeFailed = resume === null ? null : "link" in resume ? resume.problem : resume.failed ? "Couldn't start recording. Check that the microphone is allowed, and try again." : null;
  const items: ReactNode[] = facts !== null ? [
    <Text key="meeting" style={styles.place} testID="note-meeting-facts">{facts}</Text>,
    ...carryOn,
    ...(touch ? [] : [
      <PropertyChip
        key="rest"
        style={look}
        markColor={colors.muted}
        label={`${rows.length} properties`}
        hidden={lastHidden}
        lead={null}
        accessibilityLabel={`Show this note's ${rows.length} properties`}
        onPress={() => setExpanded(true)}
        opensRows
        testID="note-properties"
      />,
    ]),
  ] : [
    ...(place === "" ? [] : [<Text key="place" numberOfLines={1} style={styles.place} testID="note-place">{place}</Text>]),
    ...shown.map((chip) => (
      <PropertyChip
        key={chip.key}
        style={look}
        touch={touch}
        set
        status={chip.key === "status"}
        markColor={colors.text}
        label={chip.label}
        lead={null}
        {...(chip.key === "status" ? { tone: groupWordsTone(statusTone(chip, statuses)) } : {})}
        accessibilityLabel={writable ? `Change ${CHIP_NAMES[chip.key].toLowerCase()}, ${chip.label}` : `${CHIP_NAMES[chip.key]}, ${chip.label}`}
        onPress={writable ? (anchor) => choose(chip.key, anchor) : undefined}
        testID={`note-chip-${chip.key}`}
      />
    )),
    ...(rest === 0
      ? []
      : [
          <PropertyChip
            key="rest"
            style={look}
            touch={touch}
            markColor={colors.muted}
            label={shown.length > 0 ? `${rest} more` : rest === 1 ? "1 property" : `${rest} properties`}
            lead={null}
            accessibilityLabel={`Show this note's ${rows.length} properties`}
            onPress={() => setExpanded(true)}
            opensRows
            testID="note-properties"
          />,
        ]),
    ...carryOn,
    ...(lastChange == null ? [] : [<LastChangeLine key="last" touch={touch} {...lastChange} />]),
    ...(addable
      ? [
          <PropertyChip
            key="add"
            style={look}
            markColor={colors.muted}
            label="Add a property"
            hidden={!showAdd}
            lead={null}
            accessibilityLabel="Add a property"
            onPress={(anchor) => setOpen({ kind: "menu", items: moreItems([...chips.unset, ...chips.more]), title: "Add a property", anchor })}
            testID="note-chip-more"
          />,
        ]
      : []),
  ];

  if (!keepsRoom && items.length === 0 && !expanded && open === null && problem === null) return null;

  return (
    <View style={[styles.wrap, room]} testID="note-chips">
      {expanded ? (
        <Properties rows={rows} touch={touch} addAsked={addAsked + asks} onSet={onSet} onClose={() => setExpanded(false)} />
      ) : (
        <View style={[styles.row, touch && styles.rowTouch]}>
          {items.map((item, at) => (
            <View key={at} style={styles.item}>
              {at === 0 ? null : (
                <Text aria-hidden style={[styles.dot, at === items.length - 1 && lastHidden && styles.dotHidden]}>
                  ·
                </Text>
              )}
              {item}
            </View>
          ))}
        </View>
      )}
      {expanded ? carryOn : null}
      {resumeFailed === null ? null : <Text variant="rowSub" style={styles.failed} testID="meeting-resume-failed">{resumeFailed}</Text>}
      {open?.kind === "tags" ? (
        <TagPanel
          suggestions={[]}
          onAdd={(tag) => writeWith("tags", (current) => withTag(current, tag))}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === "due" ? (
        <DuePanel
          now={new Date(now)}
          onPick={(day) => {
            setOpen(null);
            write("due", day);
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {problem === null ? null : (
        <Text variant="meta" style={styles.problem} role="alert" testID="note-chips-problem">
          {problem}
        </Text>
      )}
      {open?.kind === "menu" ? (
        <Menu<string>
          items={open.items}
          {...(open.anchor === undefined ? {} : { anchor: open.anchor })}
          title={open.title}
          // The menu dismisses itself after every choice: close only a menu, never the box that choice just opened.
          onDismiss={() => setOpen((now) => (now?.kind === "menu" ? null : now))}
          onSelect={(id) => select(id, open.anchor)}
        />
      ) : null}
      {open?.kind === "owner" && source?.searchOwners !== undefined ? (
        <OwnerPicker
          current=""
          search={source.searchOwners}
          prefer={[]}
          anchor={open.anchor}
          savesTo={null}
          onChoose={(owner) => {
            setOpen(null);
            if (owner === null) write("owner", null);
            else writeWith("owner", (current) => withOwner(current, owner));
          }}
          onDismiss={() => setOpen(null)}
        />
      ) : null}
    </View>
  );
}

/** The list one property offers, with a way off it when the note has it. */
export function valueItems(key: ChipKey, set: readonly SetChip[], statuses: StatusList, now: number): MenuItem<string>[] {
  const current = set.find((chip) => chip.key === key)?.raw ?? null;
  const clear = (label: string): MenuItem<string>[] =>
    current === null ? [] : [{ id: `clear:${key}`, label, separatorBefore: true }];
  switch (key) {
    case "status": {
      const items: MenuItem<string>[] = [];
      statusMenu(statuses).forEach((section, at) => {
        const words = section.words.filter((word) => word !== "");
        if (words.length === 0) return;
        items.push({ id: `head:${at}`, label: section.label, disabled: true, groupName: true, separatorBefore: items.length > 0 });
        for (const word of words) {
          items.push({ id: `set:status:${word}`, label: isolateForDisplay(statusLabel(word)), checked: current?.toLowerCase() === word.toLowerCase() });
        }
      });
      return [...items, ...clear("No status")];
    }
    case "priority":
      return [
        ...PRIORITIES.map((id, at) => ({ id: `set:priority:${id}`, label: priorityWord(at as Priority), checked: current === id })),
        ...clear("No priority"),
      ];
    case "estimate":
      return [
        ...ESTIMATES.map((size) => ({ id: `set:estimate:${size}`, label: size, detail: ESTIMATE_HINTS[size], checked: current === size })),
        ...clear("No estimate"),
      ];
    case "due":
      return [
        ...(Object.keys(DUE_PRESET_LABELS) as DuePreset[]).map((id) => ({
          id: `preset:due:${id}`,
          label: DUE_PRESET_LABELS[id],
          checked: current !== null && current === duePreset(id, new Date(now)),
        })),
        { id: "pick:due", label: "Pick a date…" },
        ...clear("No due date"),
      ];
    case "owner":
    case "tags":
      return clear(key === "owner" ? "No owner" : "No tags");
  }
}

function statusTone(chip: SetChip, statuses: StatusList): StatusTone {
  return groupOfStatus(chip.raw, statuses) ?? (chip.label === "On track" ? "in-progress" : "unplaced");
}

/** Who, when and where it stands: the rest is a press away, so the line stays one line. */
const SHOWN = 3;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { gap: space.x2 },
    row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", minHeight: 20 },
    rowTouch: { minHeight: 22 },
    item: { flexDirection: "row", alignItems: "center", maxWidth: "100%" },
    dot: { width: 20, textAlign: "center", lineHeight: 20, fontSize: pointerType.ui, color: colors.muted },
    dotHidden: { opacity: 0 },
    place: { flexShrink: 1, fontSize: touchType.meta, lineHeight: 22, color: colors.muted },
    problem: { color: colors.critText },
    failed: { color: colors.warnText },
  });
