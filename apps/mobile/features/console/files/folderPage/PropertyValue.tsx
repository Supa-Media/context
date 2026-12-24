/**
 * One property value on a folder page — a project's status or owner — and,
 * for somebody who may change it, the menu that does.
 *
 * The React Native counterpart of the list block's `ValueMenu`, offering the
 * same choices in the same order: the values already in use (checked when it
 * is this one), then "New value…", which turns the value into a one-line
 * field, then "Clear" where there is something to clear. When the write would
 * create the note it lands in, the menu says so before anything is pressed.
 * The menu is the app's own `Menu` — a popover under a pointer, a sheet under
 * a thumb — so this draws no chrome of its own.
 *
 * A status is offered in its groups instead (`sections`): each group's name
 * as a heading, No status first in Not started, and "Edit statuses…" in
 * place of "New value…" — a status is added to a group, never typed loose
 * onto one note, so it always has a group (`statuses.ts`).
 *
 * An owner is chosen, never typed: given `owners`, pressing the value opens
 * `OwnerPicker` — the workspace's people and connected agents, searched on the
 * server — in place of the menu, and there is no "New value…" to press.
 *
 * Unset and editable, it reads `Set status`: muted, and accent under the
 * pointer, the one affordance a folder needs to become a project. Unset and
 * not editable, it draws nothing — a member is not shown a control that
 * would only ever fail.
 */

import { useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, TextInput, View, type StyleProp, type TextStyle } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { Icon } from "../../../design/components/Icon";
import { Menu } from "../../../design/components/Menu";
import { Text, type TextVariant } from "../../../design/components/Text";
import { fonts, pointerType, radii } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import type { MenuItem } from "../menu";
import type { OwnerSearch } from "../owners";
import { OwnerPicker } from "./OwnerPicker";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { GAP } from "../../../design/components/popoverPlacement";
import { useFieldFont } from "../../../design/fieldFont";
import { useHoverTitle } from "../../../design/useHoverTitle";

export interface PropertyValueProps {
  /** The frontmatter key, which names the menu and the field. */
  property: string;
  /** The value as written, or `""` when unset. */
  value: string;
  choices: readonly string[];
  /** `overview.md` when choosing would create it; shown in the menu. */
  savesTo?: string | null;
  /** Null when the reader may not change it. */
  onChoose: ((value: string | null) => void) | null;
  /** Offer these groups of values instead of `choices`, with no "New value…"; `""` is none. */
  sections?: readonly { readonly label: string; readonly words: readonly string[] }[];
  /** "Edit statuses…" at the foot of a sectioned menu; null or absent to leave it out. */
  onEditList?: (() => void) | null;
  /** "Just a note" at the foot of a sectioned menu, writing this word; absent to leave it out. */
  noteWord?: string | null;
  /** Pick from people and agents instead of the menu; `prefer` is the folder's owners, most used first. */
  owners?: {
    readonly search: OwnerSearch;
    readonly prefer: readonly string[];
    /** Who this note names as its owner; asked only when the search says `suggests`. */
    readonly suggest?: (prefer: readonly string[]) => Promise<string | null>;
    /** How an owner line is shown: `@seyi` for one written as an address. */
    readonly label?: (value: string) => string;
    /** Add a name to the workspace's agents; absent where the list can't change. */
    readonly addAgent?: (name: string) => Promise<string | null>;
    /** Whether an owner line names an agent, which is marked beside it. */
    readonly isAgent?: (value: string) => boolean;
  };
  /**
   * A value picked from `choices` and never typed, each read through this: an
   * area's folder as its name. There is then no "New value…"; Clear removes it.
   */
  named?: (value: string) => string;
  variant?: TextVariant;
  /** What an unset value reads; `Set owner` by default. Shown to a reader too when given. */
  unsetLabel?: string;
  /** Drawn before the value, inside its button: an owner's face, which then marks an agent itself. */
  lead?: ReactNode;
  /**
   * Drawn invisible until something asks for it — a row under the pointer —
   * but still there, so its menu does not close when the pointer moves into
   * it and leaves the row.
   */
  quiet?: boolean;
  /**
   * Only `lead` is drawn, as the button: a List row's status dot or owner's
   * face. The row is itself a button, and on the web a `role="button"` is a
   * `<button>`, which HTML does not allow inside another, so this one has no
   * role; its name still says what it does.
   */
  glyph?: boolean;
  /** What a screen reader hears for the value instead of its word, e.g. a project's status with its percent. */
  spokenAs?: string;
  /** The colour of a set value; unset and hovered have their own. */
  style?: StyleProp<TextStyle>;
  testID?: string;
}

type Id = `choice:${number}` | `head:${number}` | "new" | "clear" | "saves" | "edit" | "note";

export function PropertyValue({
  property,
  value,
  choices,
  savesTo = null,
  onChoose,
  sections,
  onEditList = null,
  noteWord = null,
  owners,
  named,
  variant = "tree",
  unsetLabel,
  lead,
  quiet = false,
  glyph = false,
  spokenAs,
  style,
  testID,
}: PropertyValueProps) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const fieldFont = useFieldFont();
  const trigger = useRef<View>(null);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [picking, setPicking] = useState(false);
  const [typing, setTyping] = useState(false);
  const [hovered, setHovered] = useState(false);
  // A keyboard reaches a quiet value by Tab; it shows while focused, as it does under the pointer.
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  // An owner written before handles is shown as the member it names, never rewritten here.
  const shown = value === "" ? value : named !== undefined ? named(value) : owners?.label === undefined ? value : owners.label(value);
  // An agent's thread note (`Claude (faster CI/CD thread)`) is left out of the column and kept for hovering.
  const noted = value !== "" && shown !== value && owners?.isAgent?.(value) === true;
  const spoken = spokenAs ?? (noted ? value : shown);
  useHoverTitle(trigger, noted ? value : null);
  // The model mark, so an agent reads as one in a column of people without a word for it.
  const agent =
    lead !== undefined ? (
      lead
    ) : value !== "" && owners?.isAgent?.(value) === true ? (
      <View accessibilityLabel="agent" testID="owner-agent-mark">
        <Icon name="sparkle" size={12} />
      </View>
    ) : null;

  if (onChoose === null) {
    if (value === "" && unsetLabel === undefined) return null;
    return (
      <View ref={trigger} style={styles.owner} testID={testID}>
        {agent}
        <Text
          variant={variant}
          style={[style, styles.shrink, value === "" && styles.unset]}
          numberOfLines={1}
          accessibilityLabel={value === "" ? undefined : spoken}
        >
          {value === "" ? unsetLabel : isolateForDisplay(shown)}
        </Text>
      </View>
    );
  }

  if (typing) {
    const done = (save: boolean) => {
      setTyping(false);
      const next = draft.trim();
      if (save && next !== "" && next !== value) onChoose(next);
    };
    return (
      <TextInput
        autoFocus
        value={draft}
        onChangeText={setDraft}
        onSubmitEditing={() => done(true)}
        onBlur={() => done(false)}
        onKeyPress={(event) => {
          if (event.nativeEvent.key === "Escape") done(false);
        }}
        placeholder={`New ${property}`}
        placeholderTextColor={colors.chromeMuted}
        accessibilityLabel={`New ${property}`}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.field, fieldFont]}
        testID={testID === undefined ? undefined : `${testID}-field`}
      />
    );
  }

  const current = value === "" ? null : value;
  let all: string[];
  let items: MenuItem<Id>[];
  if (sections !== undefined) {
    // Groups as dimmed headings, the way "Saves to" is a dimmed line: said, not pressed.
    all = [];
    items = [];
    sections.forEach((section, at) => {
      items.push({ id: `head:${at}`, label: section.label, disabled: true, groupName: true, separatorBefore: at > 0 });
      for (const word of section.words) {
        items.push({
          id: `choice:${all.length}`,
          label: word === "" ? `No ${property}` : isolateForDisplay(word),
          checked: word.toLowerCase() === value.toLowerCase(),
        });
        all.push(word);
      }
    });
    if (current !== null && !all.some((word) => word.toLowerCase() === current.toLowerCase())) {
      // A word the list does not hold is still this note's; shown checked, apart.
      items.unshift({ id: `choice:${all.length}`, label: isolateForDisplay(current), checked: true });
      all.push(current);
    }
    // Out of the project items altogether, back to a plain note (the owner, 2026-10-14).
    if (noteWord !== null) items.push({ id: "note", label: "Just a note", separatorBefore: true });
    if (onEditList !== null) items.push({ id: "edit", label: `Edit ${property === "status" ? "statuses" : property}…`, separatorBefore: noteWord === null });
  } else {
    all = current !== null && !choices.some((c) => c.toLowerCase() === current.toLowerCase()) ? [current, ...choices] : [...choices];
    items = [
      ...all.map((choice, index) => ({
        id: `choice:${index}` as const,
        label: isolateForDisplay(named === undefined ? choice : named(choice)),
        // No check gutter at all when nothing is chosen, so the rows line up with "New value…".
        ...(current === null ? {} : { checked: choice.toLowerCase() === current.toLowerCase() }),
      })),
      ...(named === undefined ? [{ id: "new" as const, label: "New value…", separatorBefore: all.length > 0 }] : []),
      ...(current === null ? [] : [{ id: "clear" as const, label: "Clear", ...(named === undefined ? {} : { separatorBefore: true }) }]),
    ];
  }
  // Said before anything is pressed: this choice writes a file that is not there yet.
  if (savesTo !== null) items.push({ id: "saves", label: `Saves to ${savesTo}`, disabled: true, separatorBefore: true });

  const open = () => {
    if (owners !== undefined) {
      // Opened where the value is once measured, so a popover does not start life as a sheet.
      const measure = trigger.current?.measureInWindow;
      if (measure === undefined) setPicking(true);
      else
        trigger.current?.measureInWindow((x, y, width, height) => {
          setMenu({ x, y, width, height });
          setPicking(true);
        });
      return;
    }
    setMenu({ x: 0, y: 0 });
    trigger.current?.measureInWindow?.((x, y, width, height) => setMenu({ x, y, width, height }));
  };

  const hidden = quiet && !hovered && !focused && menu === null && !picking;
  return (
    <View ref={trigger} collapsable={false} style={glyph ? styles.glyphWrap : undefined}>
      {glyph ? (
        <Pressable
          onPress={open}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          role="button"
          aria-haspopup="menu"
          aria-expanded={menu !== null || picking}
          accessibilityLabel={current === null ? `Set ${property}` : `Change ${property}, ${spoken}`}
          hitSlop={8}
          testID={testID}
          style={[styles.glyph, hovered && styles.glyphHover, hidden && styles.quiet]}
        >
          {lead}
        </Pressable>
      ) : (
      <Pressable
        onPress={open}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        role="button"
        aria-haspopup="menu"
        aria-expanded={menu !== null || picking}
        accessibilityLabel={current === null ? `Set ${property}` : `Change ${property}, ${spoken}`}
        hitSlop={6}
        testID={testID}
        style={agent === null || (current === null && lead === undefined) ? undefined : styles.owner}
      >
        {current === null && lead === undefined ? null : agent}
        <Text
          variant={variant}
          numberOfLines={1}
          style={[
            style,
            agent !== null && styles.shrink,
            current === null && styles.unset,
            hovered && styles.hover,
            quiet && !hovered && !focused && menu === null && styles.quiet,
          ]}
        >
          {current === null ? (unsetLabel ?? `Set ${property}`) : isolateForDisplay(shown)}
        </Text>
      </Pressable>
      )}
      {owners === undefined || !picking ? null : (
        <OwnerPicker
          current={shown}
          search={owners.search}
          prefer={owners.prefer}
          {...(owners.suggest === undefined ? {} : { suggest: owners.suggest })}
          {...(owners.addAgent === undefined ? {} : { onAddAgent: owners.addAgent })}
          anchor={menu === null ? null : { x: menu.x, y: menu.y + (menu.height ?? 0) + GAP }}
          savesTo={savesTo}
          onChoose={onChoose}
          onDismiss={() => {
            setPicking(false);
            setMenu(null);
          }}
        />
      )}
      {menu === null || owners !== undefined ? null : (
        <Menu<Id>
          items={items}
          {...(menu.x === 0 && menu.y === 0 ? {} : { anchor: menu })}
          title={property.charAt(0).toUpperCase() + property.slice(1)}
          onDismiss={() => setMenu(null)}
          onSelect={(id) => {
            setMenu(null);
            if (id === "new") {
              setDraft("");
              setTyping(true);
            } else if (id === "clear") onChoose(null);
            else if (id === "edit") onEditList?.();
            else if (id === "note" && noteWord !== null) onChoose(noteWord);
            else if (id.startsWith("choice:")) {
              const choice = all[Number(id.slice("choice:".length))];
              if (choice === undefined || choice.toLowerCase() === value.toLowerCase()) return;
              onChoose(choice === "" ? null : choice);
            }
          }}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    unset: { color: colors.chromeMuted },
    hover: { color: colors.accentText },
    quiet: { opacity: 0 },
    glyph: { alignItems: "center", justifyContent: "center", borderRadius: radii.pill, cursor: "pointer" as never, flexShrink: 1, minWidth: 0 },
    /** A glyph's words (status words saying why) give way to their row rather than push past it. */
    glyphWrap: { flexShrink: 1, minWidth: 0 },
    glyphHover: { opacity: 0.7 },
    owner: { flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 },
    shrink: { flexShrink: 1 },
    field: {
      fontFamily: fonts.body,
      fontSize: pointerType.ui,
      color: colors.text,
      minWidth: 120,
      height: 24,
      paddingHorizontal: 6,
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.sm,
      backgroundColor: "transparent",
    },
  });
