/** What stands over the Projects List: how many projects are in each state, each a filter, then Filter and Group with their menus. */

import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Menu, SideScroll, space, SwipeChoice, Text, type Anchor } from "@context/sdk/screens";
import { ownersOf, type FolderItem } from "@context/sdk/folder";
import { areaLabelOf, type ProjectFilter, type ProjectGroupBy, type ProjectQuick, type quickCounts } from "./logic/projectFilters";

const GROUP_WORDS: Record<ProjectGroupBy, string> = { priority: "Priority", status: "Status", owner: "Owner", area: "Area" };
const BYS = Object.keys(GROUP_WORDS) as ProjectGroupBy[];
const KINDS = ["owner", "status", "area"] as const;

export interface ListToolsProps {
  readonly items: readonly FolderItem[];
  readonly counts: ReturnType<typeof quickCounts>;
  readonly quick: ProjectQuick;
  readonly onQuick: (quick: ProjectQuick) => void;
  readonly by: ProjectGroupBy;
  readonly filter: ProjectFilter;
  readonly onState: (next: { by: ProjectGroupBy; filter: ProjectFilter }) => void;
  /** Whether the table is drawn, so everything here has the room to sit on one line. */
  readonly wide: boolean;
}

export function ListTools({ items, counts, quick, onQuick, by, filter, onState, wide }: ListToolsProps) {
  const chips = counts.map((each) => (
    <SwipeChoice
      key={each.quick}
      label={each.label}
      on={each.quick === quick}
      onPress={() => onQuick(each.quick === quick ? "active" : each.quick)}
      accessibilityLabel={each.label}
      testID={`projects-count-${each.quick}`}
    />
  ));
  const choices: Record<(typeof KINDS)[number], readonly string[]> = {
    owner: distinct(items.flatMap((item) => ownersOf(item.properties).map((owner) => owner.toLowerCase()))),
    status: distinct(items.map((item) => item.status).filter((status) => status !== "")),
    area: distinct(items.map(areaLabelOf)),
  };
  const toggle = (id: string) => {
    const kind = KINDS.find((each) => id.startsWith(`${each}:`));
    if (kind === undefined) return;
    const value = id.slice(kind.length + 1);
    const picked = filter[kind];
    onState({ by, filter: { ...filter, [kind]: picked.includes(value) ? picked.filter((each) => each !== value) : [...picked, value] } });
  };
  // Held here, not in the button: the buttons move when the List's width does, and an open menu stays open.
  const [menu, setMenu] = useState<{ kind: "filter" | "group"; anchor: Anchor } | null>(null);
  const menus = (
    <View style={styles.menus}>
      <MenuButton
        label="Filter"
        marked={KINDS.some((kind) => filter[kind].length > 0)}
        open={menu?.kind === "filter"}
        onOpen={(anchor) => setMenu({ kind: "filter", anchor })}
        testID="projects-filter"
      />
      <MenuButton label={`Group: ${GROUP_WORDS[by]}`} open={menu?.kind === "group"} onOpen={(anchor) => setMenu({ kind: "group", anchor })} testID="projects-group" />
    </View>
  );
  const inMenu =
    menu?.kind === "group"
      ? {
          title: "Group",
          items: BYS.map((each) => ({ id: `by:${each}`, label: GROUP_WORDS[each], checked: each === by })),
          pick: (id: string) => onState({ by: id.slice("by:".length) as ProjectGroupBy, filter }),
        }
      : {
          title: "Filter",
          items: KINDS.flatMap((kind) => choices[kind].map((value) => ({ id: `${kind}:${value}`, label: value, checked: filter[kind].includes(value) }))),
          pick: toggle,
        };
  return (
    <>
      <View style={styles.toolbar} testID="projects-toolbar">
        {wide ? (
          <View style={styles.chips} testID="projects-counts">
            {chips}
          </View>
        ) : (
          // Beside an open panel and on a phone the counts keep one line and scroll sideways with the edge fade, never
          // wrapping (UI guide call 4 A), so the List's first row stays put.
          <SideScroll style={styles.chipScroll} contentContainerStyle={styles.chipLine} testID="projects-counts">
            {chips}
          </SideScroll>
        )}
        {wide ? menus : null}
      </View>
      {/* Short of the table's width Filter and Group take a line of their own, so the counts keep theirs. */}
      {wide ? null : <View style={styles.menusAlone}>{menus}</View>}
      {menu === null ? null : (
        <Menu
          title={inMenu.title}
          items={inMenu.items}
          anchor={menu.anchor}
          onSelect={(id: string) => {
            inMenu.pick(id);
            setMenu(null);
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
    </>
  );
}

interface MenuButtonProps {
  readonly label: string;
  /** A dot after the words: something is picked in this menu. */
  readonly marked?: boolean;
  readonly open: boolean;
  readonly onOpen: (anchor: Anchor) => void;
  readonly testID: string;
}

function MenuButton({ label, marked = false, open, onOpen, testID }: MenuButtonProps) {
  const button = useRef<View>(null);
  return (
    <View ref={button}>
      <Button
        label={label}
        kind="quiet"
        size="sm"
        hasPopup="menu"
        expanded={open}
        trailing={marked ? <Text variant="meta">•</Text> : undefined}
        onPress={() => button.current?.measureInWindow((x, y, width, height) => onOpen({ x, y, width, height }))}
        testID={testID}
      />
    </View>
  );
}

const distinct = (words: readonly string[]) => [...new Set(words)].sort((a, b) => a.localeCompare(b));

const styles = StyleSheet.create({
  toolbar: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
  // The choices carry 6 of their own room for the highlighter; the first word still starts on the title's line.
  chips: { marginLeft: -6, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2, flexGrow: 1, flexShrink: 1, maxWidth: "100%" },
  // The scroll cuts what is past its edges, so it holds the room a thumb has round a word.
  chipScroll: { marginLeft: -6, marginVertical: -7, flexGrow: 0, flexShrink: 1, maxWidth: "100%" },
  chipLine: { paddingVertical: 7, flexDirection: "row", alignItems: "center", gap: space.x2 },
  // Wraps: a lead's long name on a phone sends Group to a line of its own rather than off the edge.
  menus: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2 },
  menusAlone: { marginBottom: space.x2 },
});
