/**
 * A key's People section in the Vault (vault sharing boards 1 and 2):
 * whoever has it, each with their own AIs nested under them, what they can
 * do ("Use only" or "Use and see"), and Remove, which says once in bold red
 * what it does. Under them, the Share field: type a name, pick a person, a
 * group or everyone in the workspace, and Share.
 *
 * Drawn for somebody who may manage the key only; everyone else sees their
 * own AIs in the panel's "AIs that can use it" list.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { TextField } from "../../design/components/Input";
import { Menu } from "../../design/components/Menu";
import { useMenuAnchor } from "../../design/components/menuAnchor";
import type { Anchor } from "../../design/components/popoverPlacement";
import { Text } from "../../design/components/Text";
import { radii } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import type { MenuItem } from "../files/menuItem";
import { AgentFace } from "../map/live/ui/ActorFace";
import { PersonFace } from "../faces/PersonFace";
import { Segmented } from "../../vault/Segmented";
import {
  LEVEL_OPTIONS,
  LEVEL_QUESTION,
  aisByPerson,
  giveSuggestions,
  initialsOf,
  levelHint,
  levelLabel,
  moveLine,
  shareRowLine,
  takeBackLine,
  type VaultMoveTarget,
  type VaultShareChoices,
} from "../../vault/vaultPeople";
import { vaultClientLine, type VaultClient, type VaultEntry, type VaultLevel, type VaultShareRow } from "../../vault/vaultSettings";

export function VaultPeople({
  entry,
  choices,
  busy,
  now,
  onGive,
  onTakeBack,
  onCutOff,
  moveTargets = [],
  onMove,
}: {
  entry: VaultEntry;
  /** Who the key can be given to; null while it is read. */
  choices: VaultShareChoices | null;
  busy: boolean;
  now?: Date;
  onGive: (to: string, level: VaultLevel) => Promise<boolean>;
  onTakeBack: (to: string) => void;
  onCutOff: (clientId: string, by?: string) => void;
  /** Shared workspaces a personal key can move to (vault sharing board 5). */
  moveTargets?: VaultMoveTarget[];
  onMove?: (target: VaultMoveTarget) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const rows = entry.people ?? [];
  const { rows: ais, others } = aisByPerson(entry);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<{ to: string; title: string } | null>(null);
  const [level, setLevel] = useState<VaultLevel>("use");
  const [moving, setMoving] = useState<VaultMoveTarget | null>(null);
  const shared = choices?.workspace.kind === "shared";
  const suggestions = choices !== null && picked === null && typed.trim() !== "" ? giveSuggestions(choices, typed, entry) : [];

  const give = async () => {
    if (picked === null) return;
    if (await onGive(picked.to, level)) {
      setPicked(null);
      setTyped("");
    }
  };
  const aiRows = (clients: VaultClient[]) =>
    clients.map((client) => (
      <View key={`${client.by ?? ""}-${client.id}`} style={styles.ai}>
        <AgentFace name={client.name ?? "AI"} size={20} />
        <Text variant="rowSub" style={styles.flex} numberOfLines={2}>
          <Text variant="rowTitle">{client.name ?? "An AI"}</Text>
          {` · ${vaultClientLine(client, entry.proxy?.uses, now)}`}
        </Text>
        <CutButton label="Cut off" disabled={busy} testID={`vault-cut-${client.by ?? "you"}-${client.id}`} onPress={() => onCutOff(client.id, client.by)} />
      </View>
    ));

  return (
    <View style={styles.section} testID="vault-people">
      <Text variant="eyebrow">{entry.proxy !== null ? "People and their AIs" : "People"}</Text>
      {rows.map((row, index) => (
        <View key={row.to} style={styles.person} testID={`vault-person-${row.to}`}>
          <View style={styles.personRow}>
            <Face name={row.kind === "everyone" ? choices?.workspace.handle ?? "*" : row.isYou ? row.handle ?? row.name : row.name} square={row.kind !== "person"} />
            <View style={styles.who}>
              <Text variant="rowTitle" numberOfLines={1}>
                {row.isYou ? "You" : row.name}
              </Text>
              <Text variant="rowSub" numberOfLines={2}>
                {shareRowLine(row, index === 0, now)}
              </Text>
            </View>
            {index === 0 || confirming === row.to ? null : (
              <View style={styles.controls}>
                <LevelMenu row={row} busy={busy} onChange={(next) => void onGive(row.to, next)} />
                <CutButton label="Remove" disabled={busy} testID={`vault-take-${row.to}`} onPress={() => setConfirming(row.to)} />
              </View>
            )}
          </View>
          {confirming === row.to ? (
            <View style={styles.confirm}>
              <Text variant="rowTitle" style={styles.oneWay}>
                {takeBackLine(row)}
              </Text>
              <View style={styles.confirmButtons}>
                <Button
                  label="Remove"
                  variant="dialogDanger"
                  disabled={busy}
                  testID={`vault-take-yes-${row.to}`}
                  onPress={() => {
                    setConfirming(null);
                    onTakeBack(row.to);
                  }}
                />
                <Button label="Keep" variant="dialog" disabled={busy} onPress={() => setConfirming(null)} testID={`vault-take-keep-${row.to}`} />
              </View>
            </View>
          ) : null}
          {entry.proxy !== null ? <View style={styles.nested}>{aiRows(ais.get(row.to) ?? [])}</View> : null}
        </View>
      ))}
      {others.map((other) => (
        <View key={other.by} style={styles.person}>
          <View style={styles.personRow}>
            <Face name={other.name} />
            <View style={styles.flex}>
              <Text variant="rowTitle" numberOfLines={1}>
                {other.name}
              </Text>
              <Text variant="rowSub">Has it through a group or everyone</Text>
            </View>
          </View>
          <View style={styles.nested}>{aiRows(other.clients)}</View>
        </View>
      ))}
      {choices === null ? null : !shared ? (
        <View style={styles.give} testID="vault-give-personal">
          <Text variant="hint">
            {onMove !== undefined && moveTargets.length > 0
              ? "Only you. To give it to teammates, move it to a shared workspace."
              : "Keys in your personal workspace stay yours. To give this one to people, save it in a shared workspace you own or edit."}
          </Text>
          {moving !== null ? (
            <View style={styles.confirm0}>
              <Text variant="rowTitle" style={styles.oneWay}>
                {moveLine(moving.handle)}
              </Text>
              <View style={styles.confirmButtons}>
                <Button
                  label={`Move to @${moving.handle}`}
                  variant="dialogDanger"
                  disabled={busy}
                  testID="vault-move-yes"
                  onPress={() => {
                    setMoving(null);
                    onMove?.(moving);
                  }}
                />
                <Button label="Keep it here" variant="dialog" disabled={busy} onPress={() => setMoving(null)} testID="vault-move-keep" />
              </View>
            </View>
          ) : onMove !== undefined ? (
            <View style={styles.levels}>
              {moveTargets.map((target) => (
                <Button
                  key={target.workspaceId}
                  label={`Move to @${target.handle}`}
                  variant="dialog"
                  disabled={busy}
                  onPress={() => setMoving(target)}
                  testID={`vault-move-${target.handle}`}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : (
        <View style={styles.give}>
          <Text variant="rowTitle">{LEVEL_QUESTION}</Text>
          <Segmented label={LEVEL_QUESTION} options={LEVEL_OPTIONS} value={level} onChange={setLevel} disabled={busy} testID="vault-give-level" />
          <Text variant="rowSub" style={styles.levelHint} testID="vault-give-level-hint">
            {levelHint(level, entry.type)}
          </Text>
          <View style={styles.giveRow}>
            <TextField
              label="Add a teammate or group"
              labelHidden
              placeholder="Add a teammate or group"
              value={picked?.title ?? typed}
              onChangeText={(text) => {
                setPicked(null);
                setTyped(text);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              containerStyle={styles.flex}
              testID="vault-give-input"
            />
            <Button label="Share" variant={picked ? "dialogPrimary" : "dialog"} disabled={busy || picked === null} onPress={() => void give()} testID="vault-give" />
          </View>
          {suggestions.length > 0 ? (
            <View style={styles.list} testID="vault-give-suggestions">
              {suggestions.map((one, index) => (
                <Pressable
                  key={one.to}
                  accessibilityRole="button"
                  onPress={() => setPicked({ to: one.to, title: one.title })}
                  style={({ pressed }) => [styles.option, index > 0 && styles.divided, pressed && styles.pressed]}
                  testID={`vault-give-to-${one.to}`}
                >
                  <Face name={one.kind === "everyone" ? choices.workspace.handle : one.title} square={one.kind !== "person"} />
                  <View style={styles.flex}>
                    <Text variant="rowTitle" numberOfLines={1}>
                      {one.title}
                    </Text>
                    <Text variant="rowSub" numberOfLines={1}>
                      {one.sub}
                    </Text>
                  </View>
                </Pressable>
              ))}
              <Text variant="rowSub" style={styles.foot}>
                Only people in @{choices.workspace.handle}. Their AIs never see the value either way.
              </Text>
            </View>
          ) : typed.trim() !== "" && picked === null ? (
            <Text variant="hint">Nobody in @{choices.workspace.handle} by that name.</Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

/**
 * "Use only ▾": the trigger stays where it is, and the two choices open from it
 * in the shared `Menu` (UI guide 3-components, "Menu") rather than in place.
 */
function LevelMenu({ row, busy, onChange }: { row: VaultShareRow; busy: boolean; onChange: (level: VaultLevel) => void }) {
  const styles = useThemedStyles(makeStyles);
  const trigger = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  const items: MenuItem<VaultLevel>[] = LEVEL_OPTIONS.map((option) => ({
    id: option.value,
    label: levelLabel(option.value),
    checked: option.value === row.level,
    testID: `vault-level-${row.to}-${option.value}`,
  }));
  return (
    <>
      <Pressable
        ref={trigger.ref}
        accessibilityRole="button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        disabled={busy}
        onPress={() => trigger.measure(setAt)}
        style={styles.level}
        testID={`vault-level-${row.to}`}
      >
        <Text variant="mini">{levelLabel(row.level)} ▾</Text>
      </Pressable>
      {at === null ? null : (
        <Menu
          items={items}
          anchor={at}
          onSelect={(next) => {
            if (next !== row.level) onChange(next);
          }}
          onDismiss={() => setAt(null)}
        />
      )}
    </>
  );
}

/** A person is their face (`PersonFace`: photo, workspace icon, else the Supa mark); a group or everyone keeps its square. */
function Face({ name, square = false }: { name: string; square?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  if (!square) return <PersonFace name={name} size={28} />;
  return (
    <View style={[styles.face, square && styles.faceSquare]}>
      <Text variant="mini" style={[styles.faceText, square && styles.faceSquareText]}>
        {initialsOf(name)}
      </Text>
    </View>
  );
}

/** The board's Cut off and Remove: red words in a red outline, quieter than a filled button. */
export function CutButton({ label, disabled, testID, onPress }: { label: string; disabled: boolean; testID: string; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.cut, pressed && styles.cutPressed, disabled && styles.cutDisabled]}
      testID={testID}
    >
      <Text variant="mini" style={styles.cutText}>
        {label}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 8 },
    person: { gap: 6, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    personRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
    // The name keeps a readable width; on a phone the controls wrap under it.
    who: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 0 },
    controls: { flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto" },
    nested: { paddingLeft: 46, gap: 2 },
    ai: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
    confirm: { gap: 8, paddingLeft: 46 },
    confirm0: { gap: 8 },
    confirmButtons: { flexDirection: "row", gap: 8 },
    oneWay: { color: colors.critText, fontWeight: "700" },
    levels: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
    level: {
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: radii.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
    },
    face: { width: 36, height: 36, borderRadius: radii.tile, backgroundColor: colors.chipFill, alignItems: "center", justifyContent: "center" },
    faceSquare: { borderRadius: radii.md, backgroundColor: colors.text },
    faceText: { color: colors.muted, fontWeight: "700" },
    faceSquareText: { color: colors.surface },
    give: { gap: 8, marginTop: 6 },
    levelHint: { paddingHorizontal: 4, marginTop: -2 },
    giveRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    list: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      borderRadius: radii.card,
      backgroundColor: colors.surface,
      overflow: "hidden",
    },
    option: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 12, minHeight: 48 },
    divided: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    pressed: { backgroundColor: colors.rowSelected },
    foot: { paddingVertical: 8, paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    cut: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: radii.md, borderWidth: 1, borderColor: colors.critBorder },
    cutPressed: { backgroundColor: colors.critWash },
    cutDisabled: { opacity: 0.5 },
    cutText: { color: colors.critText, fontWeight: "600" },
    flex: { flex: 1, minWidth: 0 },
  });
