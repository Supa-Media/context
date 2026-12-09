/**
 * DRAFT, for Sayo's pick only (Urkel, 2026-12-09): three ways to choose an area's Delegate, drawn from the app's own
 * components. Read only in e2e fixture builds, from `?picker=a|b|c`; any other build draws today's menu.
 *
 *  A  In the panel: a find field and the bots grouped by whose they are, each with its face and the areas it holds.
 *  B  The ⌘K palette, as a picker: search first, keyboard, one line per bot.
 *  C  Today's menu, tidied: faces, names as names, one line each, the owner's bots first, other agents folded.
 */

import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Palette } from "../../../../design/components/Palette";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { MenuItem } from "../../menuItem";
import type { PaletteItem } from "../../palette";
import { OwnerFace, type Face } from "../Glyphs";
import { botLabel } from "@context/shared/src/areaBots.cjs";
import type { Card } from "./seat";
import type { OwnedArea } from "@context/shared/src/areaBots.cjs";

export type PickerOption = "today" | "a" | "b" | "c";

export const pickerOption: PickerOption = (() => {
  if (process.env.EXPO_PUBLIC_E2E_FIXTURE !== "1" || typeof window === "undefined") return "today";
  const asked = new URLSearchParams(window.location.search).get("picker");
  return asked === "a" || asked === "b" || asked === "c" ? asked : "today";
})();

export const NOBODY_ID = "__nobody__";

interface PickRow {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly face: Face | null;
}
interface PickGroup {
  readonly title: string;
  readonly rows: readonly PickRow[];
  readonly folded?: boolean;
}

/** A name as a name: "relay" is drawn "Relay"; the stored word is unchanged. */
const named = (word: string) => (word === "" ? word : word[0]!.toUpperCase() + word.slice(1));

export interface PickerInputs {
  owner: string;
  bots: readonly string[];
  plain: readonly string[];
  cardFor: (holder: string, kind: Card["kind"]) => Card;
  label: (owner: string) => string;
  faceOf: (owner: string | null) => Face;
  ownedAreas?: (holder: string) => readonly OwnedArea[];
}

function roleOf(holder: string, input: PickerInputs): string {
  const areas = input.ownedAreas?.(holder) ?? [];
  const titles = areas.map((area) => area.title ?? named(area.folder.split("/").pop() ?? ""));
  if (titles.length === 0) return "No area yet";
  return titles.length <= 2 ? `Holds ${titles.join(" and ")}` : `Holds ${titles[0]} and ${titles.length - 1} more`;
}

export function pickerGroups(input: PickerInputs): PickGroup[] {
  const row = (word: string, kind: "bot" | "agent"): PickRow => {
    const card = input.cardFor(word, "agent");
    const app = kind === "bot" ? botLabel(card.bot) || "Bot" : "Agent";
    return { id: word, name: named(input.label(word)), role: `${app} · ${roleOf(word, input)}`, face: input.faceOf(word) };
  };
  const whose = new Map<string, string[]>();
  for (const bot of input.bots) {
    const person = input.cardFor(bot, "agent").belongsTo.trim() || "Nobody's";
    whose.set(person, [...(whose.get(person) ?? []), bot]);
  }
  const people = [...whose.keys()].sort((a, b) => (a === input.owner ? -1 : b === input.owner ? 1 : a.localeCompare(b)));
  return [
    { title: "", rows: [{ id: NOBODY_ID, name: "Nobody", role: "No delegate here", face: null }, { id: "Tex", name: "Tex", role: "Texting assistant", face: input.faceOf("Tex") }] },
    ...people.map((person) => ({ title: `${named(input.label(person).replace(/^@/, ""))}'s bots`, rows: whose.get(person)!.map((bot) => row(bot, "bot")).sort((a, b) => a.name.localeCompare(b.name)) })),
    { title: "Other agents", rows: input.plain.map((agent) => row(agent, "agent")).sort((a, b) => a.name.localeCompare(b.name)), folded: true },
  ];
}

/* ------------------------------------------------------------------ A ---- */

export function InlineBotPicker({ input, chosen, onChoose, onClose }: { input: PickerInputs; chosen: string | null; onChoose: (id: string) => void; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [query, setQuery] = useState("");
  const [unfolded, setUnfolded] = useState(false);
  const groups = useMemo(() => pickerGroups(input), [input]);
  const q = query.trim().toLowerCase();
  const match = (row: PickRow) => q === "" || row.name.toLowerCase().includes(q) || row.role.toLowerCase().includes(q);
  return (
    <View style={styles.inline} testID="bot-picker-a">
      <TextField label="Find a bot" labelHidden size="sm" value={query} onChangeText={setQuery} placeholder="Find a bot or agent" autoFocus leading={<Icon name="search" size={14} color={colors.muted} />} testID="bot-picker-find" />
      {groups.map((group) => {
        const rows = group.rows.filter(match);
        if (rows.length === 0) return null;
        const hide = group.folded === true && !unfolded && q === "";
        return (
          <View key={group.title || "top"} style={styles.group}>
            {group.title === "" ? null : (
              <Text variant="eyebrow" style={styles.head}>{group.title}</Text>
            )}
            {hide ? (
              <Pressable role="button" onPress={() => setUnfolded(true)} style={styles.more} testID="bot-picker-more">
                <Text variant="treeMeta" style={styles.link}>{`Show ${rows.length} other agents`}</Text>
              </Pressable>
            ) : (
              rows.map((row) => (
                <Pressable
                  key={row.id}
                  role="radio"
                  aria-checked={chosen === row.id || (chosen === null && row.id === NOBODY_ID)}
                  onPress={() => onChoose(row.id)}
                  style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, hovered && styles.hover]}
                >
                  {row.face === null ? <View style={styles.noFace}><Icon name="close" size={11} color={colors.muted} /></View> : <OwnerFace face={row.face} size={24} />}
                  <View style={styles.words}>
                    <Text variant="tree" numberOfLines={1}>{row.name}</Text>
                    <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>{row.role}</Text>
                  </View>
                  {chosen === row.id || (chosen === null && row.id === NOBODY_ID) ? <Icon name="check" size={14} color={colors.accent} /> : null}
                </Pressable>
              ))
            )}
          </View>
        );
      })}
      <Pressable role="button" onPress={onClose} style={styles.more}>
        <Text variant="treeMeta" style={styles.link}>Done</Text>
      </Pressable>
    </View>
  );
}

/* ------------------------------------------------------------------ B ---- */

export function PaletteBotPicker({ input, onChoose, onClose }: { input: PickerInputs; onChoose: (id: string) => void; onClose: () => void }) {
  const items = useMemo<PaletteItem[]>(
    () => pickerGroups(input).flatMap((group) => group.rows.map((row) => ({ id: row.id, label: row.name, detail: group.title === "" ? row.role : `${group.title.replace(/ bots$/, "")} · ${row.role}`, kind: "command" as const }))),
    [input],
  );
  return <Palette items={items} placeholder="Pick a delegate: a bot, Tex or an agent" emptyHeading="Delegate" emptyNote="The owner's bots first" noMatchMessage="No bot or agent by that name." onChoose={(item) => onChoose(item.id)} onDismiss={onClose} />;
}

/* ------------------------------------------------------------------ C ---- */

export const MORE_AGENTS = "__more_agents__";

export function tidyMenuItems(input: PickerInputs, chosen: string | null): MenuItem<string>[] {
  const groups = pickerGroups(input);
  const face = (row: PickRow) => (row.face === null ? undefined : <OwnerFace face={row.face} size={18} />);
  const items: MenuItem<string>[] = [];
  groups.forEach((group, at) => {
    const rows = group.rows.map((row, index) => ({
      id: row.id,
      label: row.name,
      checked: chosen === row.id || (chosen === null && row.id === NOBODY_ID),
      ...(face(row) === undefined ? {} : { leading: face(row) }),
      ...(at > 0 && index === 0 ? { separatorBefore: true } : {}),
    }));
    if (group.folded === true) items.push({ id: MORE_AGENTS, label: `${group.title} (${rows.length})`, separatorBefore: true, items: rows.map(({ separatorBefore: _s, ...rest }) => rest) });
    else items.push(...rows);
  });
  return items;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    inline: { gap: space.x2, padding: space.x2, marginTop: space.x1, borderWidth: 1, borderColor: colors.line, borderRadius: radii.md, backgroundColor: colors.surface },
    group: { gap: 2 },
    head: { color: colors.muted, marginTop: space.x1, marginBottom: 2 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 40, paddingHorizontal: space.x1, marginHorizontal: -space.x1, borderRadius: radii.sm },
    hover: { backgroundColor: colors.chipFill },
    noFace: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderStyle: "dashed", borderColor: colors.line, alignItems: "center", justifyContent: "center" },
    words: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    muted: { color: colors.muted },
    more: { alignSelf: "flex-start", paddingVertical: 2 },
    link: { color: colors.accent },
  });
