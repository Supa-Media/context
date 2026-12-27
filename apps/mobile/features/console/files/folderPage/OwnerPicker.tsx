/**
 * The owner picker: a search field over the workspace's people and connected
 * agents, and nothing to type a new owner into.
 *
 * What it offers is `owners.ts`; who matches is asked of the server as the
 * field changes (`OwnerSearch`), a moment after the last keystroke, so a
 * workspace of a hundred people is searched where the people are and only the
 * best few come back. Before anything is typed it offers the owners this
 * folder already uses, then the reader, then everybody else.
 *
 * On Premium it also asks, once, who the note names (`suggest`), and shows
 * the answer above everybody else under "Suggested". Only when the search
 * said `suggests`: elsewhere the answer is always nobody, so nobody is asked.
 *
 * An agent opens a second step, "Whose Claude?", in the same box: just the
 * agent, or somebody's (`agents.ts`). A name the agent list lacks is offered
 * to be added when `onAddAgent` is given, and then asks whose, the same way.
 *
 * The shared menu's box and its rows (`Popover`, `Row`), hung from the value.
 * On a phone it is a card near the top, because the field brings the keyboard
 * up over the lower half. Arrows move, Enter chooses, Escape closes.
 */

import { Icon } from "../../../design/components/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View, useWindowDimensions, type Role } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { BackButton } from "../../../design/components/BackButton";
import { TextField } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { PADDING_X, TIGHT_ROW_HEIGHT } from "../../../design/components/menuGeometry";
import { Row } from "../../../design/components/MenuRow";
import { Popover } from "../../../design/components/Popover";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { ownerRows, whoseRows, type OwnerResults, type OwnerRow, type OwnerSearch } from "../owners";
import { densityFor } from "../../../app/frame";

/** How long the field waits for typing to pause before it asks. */
export const OWNER_SEARCH_DELAY_MS = 150;
const WIDTH = 280;
/** A phone's card: the room of a dialog, less its edges. */
const PHONE_WIDTH = 420;
const HEIGHT = 380;
/** Missing from React Native's `Role` union, and forwarded to the DOM as-is (see `Palette`). */
const LISTBOX_ROLE = "listbox" as unknown as Role;

export function OwnerPicker({
  current,
  search,
  prefer,
  suggest,
  anchor,
  savesTo,
  onChoose,
  onDismiss,
  onAddAgent,
}: {
  current: string;
  search: OwnerSearch;
  /** The owners this folder already uses, most used first. */
  prefer: readonly string[];
  /** Who this note names as its owner, or null; see `owners.ts`. */
  suggest?: (prefer: readonly string[]) => Promise<string | null>;
  /** The value it opens from, as `Menu` takes it. */
  anchor: Anchor | null;
  savesTo: string | null;
  onChoose: (value: string | null) => void;
  onDismiss: () => void;
  /** Add a name to the workspace's agents; resolves to why not, or null. Absent where the list can't change. */
  onAddAgent?: (name: string) => Promise<string | null>;
}) {
  const styles = useThemedStyles(makeStyles);
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<OwnerResults | null>(null);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState(0);
  const asked = useRef(0);
  const [suggested, setSuggested] = useState<string | null>(null);
  const suggesting = useRef(false);
  /** The agent whose owner is being asked, or null on the first step. */
  const [whose, setWhose] = useState<string | null>(null);
  const [addProblem, setAddProblem] = useState<string | null>(null);
  // The current owner is always preferred, so a hand-typed first name finds its member.
  const preferred = useMemo(() => (current === "" ? prefer : [current, ...prefer]), [current, prefer]);

  useEffect(() => {
    const ticket = ++asked.current;
    const timer = setTimeout(
      () => {
        search(query, preferred)
          .then((found) => {
            if (ticket !== asked.current) return;
            setResults(found);
            setFailed(false);
            setFocus(0);
          })
          .catch(() => {
            if (ticket === asked.current) setFailed(true);
          });
      },
      query === "" ? 0 : OWNER_SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [search, query, preferred]);

  // Asked once, after a search says it is worth asking; a failure is no suggestion.
  const offered = results?.suggests === true;
  // The latest `suggest`, read when asking: its caller may rebuild it each render.
  const suggestNow = useRef(suggest);
  suggestNow.current = suggest;
  const open = useRef(true);
  useEffect(
    () => () => {
      open.current = false;
    },
    [],
  );
  useEffect(() => {
    const ask = suggestNow.current;
    if (!offered || ask === undefined || suggesting.current) return;
    suggesting.current = true;
    ask(preferred)
      .then((found) => {
        if (open.current) setSuggested(found);
      })
      .catch(() => {});
  }, [offered, preferred]);

  const rows = whose !== null ? whoseRows(whose, current, results) : ownerRows(query, current, results, suggested, { canAdd: onAddAgent !== undefined });
  const choices = rows.flatMap((row, index) => (row.kind === "heading" ? [] : [index]));
  const ask = (agent: string) => {
    setWhose(agent);
    setQuery("");
    setFocus(0);
    setAddProblem(null);
  };
  const choose = (row: OwnerRow | undefined) => {
    if (row === undefined || row.kind === "heading") return;
    if (row.kind === "add") {
      onAddAgent?.(row.name)
        .then((problem) => (problem === null ? ask(row.name) : setAddProblem(problem)))
        .catch(() => setAddProblem("Couldn’t add that agent just now."));
      return;
    }
    if (whose === null && row.agent !== undefined) {
      ask(row.agent);
      return;
    }
    onDismiss();
    if (row.checked) return;
    onChoose(row.value);
  };

  const note =
    addProblem !== null ? addProblem
    : failed ? "Couldn’t search just now. Try again in a moment."
    : results === null ? "Searching…"
    : choices.length === 0 ? "Nobody in this workspace matches."
    : results.truncated && query === "" ? "Type to find anybody else."
    : null;
  const placeholder = whose === null ? "Search people and agents" : "Search people";

  const button = anchor === null ? null : { x: anchor.x, y: anchor.y, width: anchor.width ?? 0, height: anchor.height ?? 0 };
  const bottom = button === null ? 0 : button.y + button.height;
  const head = (
    <View style={phone ? null : styles.head}>
      {whose === null ? null : (
        <View style={styles.step}>
          <BackButton
            to="all owners"
            bare
            onPress={() => {
              setWhose(null);
              setQuery("");
              setFocus(0);
            }}
            testID="owner-picker-back"
          />
          <Text variant="tree" style={styles.title} role="heading" testID="owner-picker-step">
            {`Whose ${isolateForDisplay(whose)}?`}
          </Text>
        </View>
      )}
      <TextField
        key={whose ?? ""}
        label={placeholder}
        labelHidden
        size="md"
        autoFocus
        value={query}
        onChangeText={(text) => {
          setQuery(text);
          setAddProblem(null);
        }}
        placeholder={placeholder}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        testID="owner-picker-field"
        onKeyPress={(event) => {
          const key = event.nativeEvent.key;
          if (key === "Escape") onDismiss();
          else if (key === "ArrowDown" || key === "ArrowUp") {
            (event as unknown as { preventDefault?: () => void }).preventDefault?.();
            if (choices.length > 0) setFocus((at) => (at + (key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
          }
        }}
        onSubmitEditing={() => choose(rows[choices[focus] ?? -1])}
      />
    </View>
  );

  return (
    <Popover
      name="Owner"
      anchor={phone || button === null ? null : { x: button.x, y: bottom, bottom, button }}
      width={phone ? PHONE_WIDTH : WIDTH}
      maxHeight={HEIGHT}
      onDismiss={onDismiss}
      head={head}
      testID="owner-picker"
    >
      <View role={LISTBOX_ROLE} aria-label="Owners" style={phone ? styles.listPhone : null} testID="owner-picker-list">
        {rows.map((row, index) => {
          if (row.kind === "heading")
            return (
              <Text key={`h:${row.label}`} variant="treeMeta" style={styles.heading}>
                {row.label}
              </Text>
            );
          const shared = {
            option: true,
            touch: phone,
            height: TIGHT_ROW_HEIGHT,
            ruled: index > 0 && rows[index - 1]?.kind !== "heading",
            focused: choices[focus] === index,
            onHover: () => setFocus(choices.indexOf(index)),
            onActivate: () => choose(row),
          };
          return row.kind === "add" ? (
            <Row key={`a:${row.name}`} id="owner-add" label={isolateForDisplay(row.label)} accessibilityLabel={row.label} leading={<Icon name="plus" size={16} />} {...shared} testID="owner-picker-add" />
          ) : (
            <Row
              key={`c:${row.value ?? ""}:${index}`}
              id={`owner-${index}`}
              label={row.value === null ? row.label : isolateForDisplay(row.label)}
              accessibilityLabel={
                (row.detail === undefined ? row.label : `${row.label}, ${row.detail}`) + (whose === null && row.agent !== undefined ? ", choose whose" : "")
              }
              {...(row.detail === undefined ? {} : { value: isolateForDisplay(row.detail) })}
              {...(row.checked ? { checked: true } : {})}
              submenu={whose === null && row.agent !== undefined}
              {...shared}
              testID="owner-picker-option"
            />
          );
        })}
      </View>
      {note === null ? null : (
        <Text variant="treeMeta" style={styles.note} role="status" testID="owner-picker-note">
          {note}
        </Text>
      )}
      {onAddAgent === undefined || whose !== null || query !== "" || results === null ? null : (
        <Text variant="treeMeta" style={styles.note} testID="owner-picker-add-hint">
          Type a name to add an agent.
        </Text>
      )}
      {savesTo === null ? null : (
        <Text variant="treeMeta" style={styles.note}>
          {`Saves to ${savesTo}`}
        </Text>
      )}
    </Popover>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The popover leaves the field its room; a phone's card has its own.
    head: { padding: PADDING_X - space.x1, paddingBottom: space.x1 },
    // A phone's card is padded for its field, and its rows keep the menu's own edge inside that.
    listPhone: { marginHorizontal: -PADDING_X, marginTop: space.x1 },
    heading: { color: colors.chromeMuted, paddingHorizontal: PADDING_X, paddingTop: space.x2, paddingBottom: 2 },
    note: { color: colors.chromeMuted, paddingHorizontal: PADDING_X, paddingVertical: 6 },
    step: { flexDirection: "row", alignItems: "center", gap: space.x1, marginBottom: space.x1 },
    title: { color: colors.text, fontWeight: "600" },
  });
