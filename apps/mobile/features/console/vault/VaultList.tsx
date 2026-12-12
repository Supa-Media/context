/**
 * The Vault (the right rail's Vault tab, and a phone's Vault page; it left
 * Settings on 2026-11-23): the keys this person may use in the open workspace
 * as a list drawn like the tree's rows, each with its icon, its name and a
 * line of status words saying who waits or when an AI last used it.
 * Picking one shows its detail: the website in a box, every AI with
 * Cut off (or Allow for one the person said no to), and the last use in a
 * sentence. Beside the list when there is room; at the panel's width the
 * detail takes the list's place, headed by one back row (`VaultBackRow`).
 *
 * Values never reach the list. Picking a key, and New key, make a fresh vault
 * link and open it in place (`VaultInline`), through the same calls as the
 * vault's own page (`/vault/<token>`): the picked key's username shows, its
 * password and values are dots until Show. Edit, at the end of the back row,
 * turns the pane into one form for the whole key (name, the website and how
 * it is sent, the values) and holds Delete. Each opening is a recorded
 * reveal, each save a logged change, and the values go when another key is
 * picked or the page closes.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from "react-native";

import { Button } from "../../design/components/Button";
import { StatusWords, type StatusTone } from "../../design/components/StatusWords";
import { TextLink } from "../../design/components/TextLink";
import { Text } from "../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { errorMessageOf } from "../../vault/vaultLink";
import {
  VAULT_FILTERS,
  inFilter,
  mayManage,
  whoseAI,
  vaultClientLine,
  vaultCountLine,
  vaultLastUsedLine,
  vaultNoClientsLine,
  vaultPinLine,
  vaultRefusedLine,
  vaultRowLine,
  vaultRowPill,
  vaultSavedLine,
  type VaultEntry,
  type VaultFilter,
  type VaultLevel,
} from "../../vault/vaultSettings";
import type { VaultMoveTarget, VaultShareChoices } from "../../vault/vaultPeople";
import type { VaultLinkCalls } from "../../vault/useVaultLinkFlow";
import { CutButton } from "./VaultPeople";
import { VaultInline } from "./VaultInline";
import { VaultBackRow, VaultFact, VaultSectionLabel } from "./VaultBackRow";
import { VaultPeople } from "./VaultPeople";
import { SketchBox } from "../../design/components/sketch/SketchBox";

export type VaultActions = {
  list: () => Promise<VaultEntry[]>;
  /** `by`: whose AI, for somebody who manages the key; without it, the reader's own (or all, for a manager). */
  cutOff: (entryId: string, clientId?: string, by?: string) => Promise<VaultEntry>;
  allow: (entryId: string, clientId: string) => Promise<VaultEntry>;
  /** A fresh vault link's token, opened in place through `calls`. */
  link: (kind: "add" | "view", entryId?: string) => Promise<string>;
  calls: VaultLinkCalls;
  /** Who a key can be given to here. */
  choices?: () => Promise<VaultShareChoices | null>;
  give?: (entryId: string, to: string, level: VaultLevel) => Promise<VaultEntry>;
  /** Take a key back; null when the reader handed it back and no longer has it. */
  takeBack?: (entryId: string, to: string) => Promise<VaultEntry | null>;
  /** Shared workspaces a personal key can move to, and the move itself (board 5). */
  moveTargets?: () => Promise<VaultMoveTarget[]>;
  move?: (entryId: string, toWorkspaceId: string) => Promise<{ handle: string }>;
};

type Opened = { mode: "add" } | { mode: "view"; entryId: string };

/** Wide enough for the list and the detail side by side, as the board draws them. */
const SIDE_BY_SIDE = 760;

/** The list and the picked key, drawn from `actions` so a test can hand it fakes. */
export function VaultList({
  actions,
  now,
  layoutWidth,
  onDepth,
}: {
  actions: VaultActions;
  /** Told whether a key or the New key form is open, so a page around the list can stand its own head aside. */
  onDepth?: (deep: boolean) => void;
  now?: Date;
  /** Tests and previews: the width to lay out for, before (or without) a measure. */
  layoutWidth?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [entries, setEntries] = useState<VaultEntry[] | null>(null);
  const [picked, setPickedState] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ what: Opened; token: string | null; n: number } | null>(null);
  const [filter, setFilter] = useState<VaultFilter>("all");
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [width, setWidth] = useState(layoutWidth ?? 0);
  const [choices, setChoices] = useState<VaultShareChoices | null>(null);
  const [moveTargets, setMoveTargets] = useState<VaultMoveTarget[]>([]);
  const { list } = actions;
  const wide = width >= SIDE_BY_SIDE;

  useEffect(() => {
    let live = true;
    list().then(
      (next) => live && setEntries(next),
      (error: unknown) => live && setProblem(errorMessageOf(error) ?? "Your keys couldn't be read. Try again."),
    );
    // Who a key can be given to is only needed to give one; a failure leaves Give out.
    actions.choices?.().then(
      (next) => live && setChoices(next),
      () => undefined,
    );
    actions.moveTargets?.().then(
      (next) => live && setMoveTargets(next),
      () => undefined,
    );
    return () => {
      live = false;
    };
    // `actions` is rebuilt each render; one read per mounted list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Any other choice closes what was opened in place, and its values with it.
  const setPicked = (entryId: string | null) => {
    setOpened(null);
    setEditing(false);
    setNotice(null);
    setPickedState(entryId);
  };
  // After a save: read the list again, the key staying picked and open.
  const changed = () =>
    void run(async () => {
      setEntries(await actions.list());
    });
  const deleted = (name: string) =>
    void run(async () => {
      setPicked(null);
      setEntries(await actions.list());
      setNotice(`Deleted “${name}”. No AI can use it now.`);
    });
  const open = (what: Opened) => {
    const n = (opened?.n ?? 0) + 1;
    setOpened({ what, token: null, n });
    void run(async () => {
      try {
        const token = await actions.link(what.mode, what.mode === "view" ? what.entryId : undefined);
        setOpened((now) => (now?.n === n ? { ...now, token } : now));
      } catch (error: unknown) {
        setOpened((now) => (now?.n === n ? null : now));
        throw error;
      }
    });
  };
  const saved = (name: string) =>
    void run(async () => {
      const next = await actions.list();
      setEntries(next);
      const added = next.filter((entry) => entry.name === name).sort((a, b) => b.savedAt - a.savedAt)[0];
      setFilter("all");
      setPicked(added?.entryId ?? null);
    });

  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (error: unknown) {
      setProblem(errorMessageOf(error) ?? "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }, []);

  /** Put a key the server sent back in place, keeping what only the list read knows (asks waiting). */
  const replace = (next: VaultEntry) =>
    setEntries((now) =>
      (now ?? []).map((entry) =>
        entry.entryId === next.entryId ? { ...next, proxy: next.proxy && { ...next.proxy, waiting: entry.proxy?.waiting ?? next.proxy.waiting } } : entry,
      ),
    );
  const cutOff = (entryId: string, clientId?: string, by?: string) => void run(async () => replace(await actions.cutOff(entryId, clientId, by)));
  const give = async (entryId: string, to: string, level: VaultLevel) => {
    let done = false;
    await run(async () => {
      if (actions.give === undefined) return;
      replace(await actions.give(entryId, to, level));
      done = true;
    });
    return done;
  };
  const move = (entryId: string, target: VaultMoveTarget) =>
    void run(async () => {
      if (actions.move === undefined) return;
      const moved = await actions.move(entryId, target.workspaceId);
      setPicked(null);
      setEntries((now) => (now ?? []).filter((entry) => entry.entryId !== entryId));
      setNotice(`Moved to @${moved.handle}. Open @${moved.handle}'s Vault to give it to people.`);
    });
  const takeBack = (entryId: string, to: string) =>
    void run(async () => {
      if (actions.takeBack === undefined) return;
      const next = await actions.takeBack(entryId, to);
      if (next !== null) return replace(next);
      // Handed back: it is no longer the reader's to list.
      setPicked(null);
      setEntries((now) => (now ?? []).filter((entry) => entry.entryId !== entryId));
      setNotice("Handed back. Your AIs can't use it now.");
    });
  const allow = (entryId: string, clientId: string) => void run(async () => replace(await actions.allow(entryId, clientId)));

  const shownEntries = (entries ?? []).filter((entry) => inFilter(entry, filter, now));
  // Side by side, a key is always picked, as on the board; narrow, the list comes first.
  const chosen = shownEntries.find((entry) => entry.entryId === picked) ?? (wide && picked === null ? (shownEntries[0] ?? null) : null);
  // A picked key opens its values at once (username shown, password as dots
  // until Show), once per pick: a failure is said, not retried in a loop.
  const autoOpened = useRef<string | null>(null);
  // A key given for AIs only has nothing to show its reader: no link is made.
  const chosenId = chosen !== null && chosen.level !== "use" ? chosen.entryId : null;
  const addingNow = opened?.what.mode === "add";
  useEffect(() => {
    if (chosenId === null || addingNow) {
      autoOpened.current = null;
      return;
    }
    if (autoOpened.current === chosenId) return;
    autoOpened.current = chosenId;
    open({ mode: "view", entryId: chosenId });
    // `open` is rebuilt each render; the pick is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenId, addingNow, opened === null]);
  // Handing back names the reader, whose id only the share choices carry.
  const me = choices?.people.find((person) => person.isMe)?.userId ?? null;
  const handBack = chosen?.givenToYou && actions.takeBack !== undefined ? me : null;
  const detail =
    chosen === null ? null : (
      <VaultDetail
        entry={chosen}
        busy={busy}
        now={now}
        onCutOff={cutOff}
        onAllow={allow}
        people={
          mayManage(chosen) && actions.give !== undefined ? (
            <VaultPeople
              entry={chosen}
              choices={choices}
              busy={busy}
              now={now}
              onGive={(to, level) => give(chosen.entryId, to, level)}
              onTakeBack={(to) => takeBack(chosen.entryId, to)}
              onCutOff={(clientId, by) => cutOff(chosen.entryId, clientId, by)}
              moveTargets={moveTargets}
              onMove={actions.move === undefined ? undefined : (target) => move(chosen.entryId, target)}
            />
          ) : null
        }
        onHandBack={handBack === null ? undefined : () => takeBack(chosen.entryId, handBack)}
        editing={editing}
        onEdit={() => setEditing(true)}
        keyView={
          opened?.what.mode === "view" && opened.what.entryId === chosen.entryId ? (
            <VaultInline
              key={opened.n}
              mode="view"
              token={opened.token}
              calls={actions.calls}
              onClose={() => setOpened(null)}
              onSaved={() => undefined}
              entry={chosen}
              editing={editing}
              onEditing={setEditing}
              onChanged={changed}
              onDeleted={deleted}
            />
          ) : null
        }
        onBack={wide ? undefined : () => setPicked(null)}
      />
    );

  const adding =
    opened?.what.mode === "add" ? (
      <VaultInline key={opened.n} mode="add" token={opened.token} calls={actions.calls} onClose={() => setOpened(null)} onSaved={saved} />
    ) : null;
  const side = adding ?? detail;
  const deep = side !== null && !wide;
  useEffect(() => {
    onDepth?.(deep);
  }, [deep, onDepth]);

  return (
    <View style={styles.frame} onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}>
      {deep ? null : (
        <View style={styles.head}>
          {/* The count line is the panel's head: sentence case, the side panel's title face (paneTitle, as the Area panel). */}
          <Text
            variant={entries !== null && entries.length > 0 ? "paneTitle" : "hint"}
            style={entries !== null && entries.length > 0 ? styles.headTitle : styles.flex}
            testID="vault-count"
          >
            {entries !== null && entries.length > 0
              ? vaultCountLine(entries)
              : entries === null && problem === null
                ? "Reading…"
                : "Keys your AIs use, never see"}
          </Text>
          <Button kind="primary" size="sm" label="+ New key" disabled={busy} testID="vault-new" onPress={() => open({ mode: "add" })} />
        </View>
      )}
      {entries !== null && entries.length === 0 && adding === null ? (
        <Text variant="hint">No keys yet. Save one with New key, or ask your AI to send you a link to add one.</Text>
      ) : null}
      {problem !== null ? <Text variant="error">{problem}</Text> : null}
      {notice !== null ? (
        <Text variant="rowSub" testID="vault-notice">
          {notice}
        </Text>
      ) : null}
      {entries !== null && (entries.length > 0 || adding !== null) ? (
        <View style={wide ? styles.split : null}>
          {(wide || side === null) && entries.length > 0 ? (
            <View style={wide ? styles.listSide : styles.list}>
              <View style={styles.filters} accessibilityRole="tablist">
                {VAULT_FILTERS.filter((option) => option.key !== "stale").map((option) => (
                  <Pressable
                    key={option.key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: filter === option.key }}
                    onPress={() => setFilter(option.key)}
                    testID={`vault-filter-${option.key}`}
                  >
                    <SketchBox look={filter === option.key ? "loop" : null} color={colors.text} seed={`vault-filter:${option.key}`} style={styles.chip}>
                      <Text variant="rowSub" style={filter === option.key ? styles.chipOnText : styles.chipText}>
                        {option.label}
                      </Text>
                    </SketchBox>
                  </Pressable>
                ))}
              </View>
              {shownEntries.length === 0 ? <Text variant="hint">No keys here.</Text> : null}
              {shownEntries.map((entry) => (
                <VaultRow
                  key={entry.entryId}
                  entry={entry}
                  now={now}
                  selected={adding === null && chosen?.entryId === entry.entryId}
                  onPress={() => setPicked(entry.entryId)}
                />
              ))}
            </View>
          ) : null}
          {side !== null ? <View style={wide && entries.length > 0 ? styles.detailSide : null}>{side}</View> : null}
        </View>
      ) : null}
    </View>
  );
}

/** vaultRowPill's tones as the shared status words: ok (on track), warn (waiting on a yes), neutral (a fact). */
const rowTone = (tone: "ok" | "warn" | "neutral"): StatusTone => (tone === "ok" ? "ok" : tone === "warn" ? "waiting" : "quiet");

function VaultRow({ entry, now, selected, onPress }: { entry: VaultEntry; now?: Date; selected: boolean; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const pill = vaultRowPill(entry, now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.row, entry.type === "secret" && entry.proxy === null && styles.rowQuiet]}
      testID={`vault-row-${entry.entryId}`}
    >
      <View style={styles.flex}>
        <Text variant="rowTitle" numberOfLines={1} style={selected ? styles.nameOn : undefined}>
          {entry.name}
        </Text>
        <Text variant="rowSub" numberOfLines={1}>
          {vaultRowLine(entry)}
        </Text>
      </View>
      {/* Who waits, or when an AI last used it, as plain status words at the row's end. */}
      {pill !== null ? (
        <StatusWords tone={rowTone(pill.tone)} testID={`vault-pill-${entry.entryId}`}>
          {pill.text.charAt(0).toUpperCase() + pill.text.slice(1)}
        </StatusWords>
      ) : null}
    </Pressable>
  );
}

function VaultDetail({
  entry,
  busy,
  now,
  onCutOff,
  onAllow,
  editing,
  onEdit,
  keyView,
  people,
  onHandBack,
  onBack,
}: {
  entry: VaultEntry;
  busy: boolean;
  now?: Date;
  onCutOff: (entryId: string, clientId?: string, by?: string) => void;
  onAllow: (entryId: string, clientId: string) => void;
  /** Edit is open: the pane is the key's form, and nothing else. */
  editing: boolean;
  onEdit: () => void;
  /** The key's values, opened in place and editable. */
  keyView: ReactNode;
  /** The People section, for somebody who may manage the key. */
  people: ReactNode;
  /** Hand back a key given to the reader by name. */
  onHandBack?: () => void;
  /** Back to the list; absent side by side, where the list is beside it. */
  onBack?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [handingBack, setHandingBack] = useState(false);
  const proxy = entry.proxy;
  const manage = mayManage(entry);
  const lastUsed = vaultLastUsedLine(entry, now);
  const refused = (proxy?.refused ?? []).filter((no) => !proxy?.clients.some((client) => client.id === no.id));
  // The values keep one place among these children, so opening Edit never
  // re-opens the key (another reveal) or loses what was typed.
  const values = (
    <View key="values" style={styles.section}>
      {keyView}
    </View>
  );
  return (
    <View style={styles.detail} testID={`vault-detail-${entry.entryId}`}>
      <VaultBackRow
        key="head"
        title={editing ? `Editing ${entry.name}` : entry.name}
        sub={vaultSavedLine(entry, now)}
        onBack={onBack}
        backLabel="Back to all keys"
        testID="vault-back"
        trailing={editing || !manage ? null : <Button kind="quiet" size="sm" label="Edit" disabled={busy} onPress={onEdit} testID="vault-edit" />}
      />
      {editing ? null : proxy !== null ? (
        <View key="site" style={styles.section}>
          <VaultSectionLabel>Only ever sent to</VaultSectionLabel>
          <VaultFact label="Site">
            <View testID="vault-site">
              <Text variant="rowTitle" numberOfLines={1}>
                {proxy.host}
              </Text>
              <Text variant="rowSub" numberOfLines={1}>
                {vaultPinLine(proxy)}
              </Text>
            </View>
          </VaultFact>
        </View>
      ) : entry.type === "card" ? (
        <View key="site" style={styles.section}>
          <VaultSectionLabel>Pays on</VaultSectionLabel>
          <VaultFact label="Site">
            <Text variant="rowTitle" testID="vault-card-sites">
              {entry.sites[0] ?? "Any checkout"}
            </Text>
          </VaultFact>
          <Text variant="hint">Before each payment Tex texts you the total and the site, and fills the card only when you say yes.</Text>
        </View>
      ) : entry.type === "login" ? (
        <View key="site" style={styles.section}>
          <VaultSectionLabel>Tex fills it on</VaultSectionLabel>
          {entry.sites.length === 0 ? <Text variant="hint">No site yet.</Text> : null}
          {entry.sites.map((site) => (
            <VaultFact key={site} label="Site">
              <Text variant="rowTitle">{site}</Text>
            </VaultFact>
          ))}
        </View>
      ) : (
        <Text key="site" variant="hint">
          Not given to AIs. You copy it yourself from here.
        </Text>
      )}
      {entry.level === "use" && !editing ? (
        <Text key="use-only" variant="hint" testID="vault-use-only">
          Your AI tools sign in for you. You can't see the {entry.type === "login" ? "password" : entry.type === "card" ? "card number" : "key"}; ask{" "}
          {entry.givenBy ?? "whoever saved it"} if you need to.
        </Text>
      ) : null}
      {keyView === null ? null : values}
      {editing || people === null ? null : <View key="people">{people}</View>}
      {editing || proxy === null || (people !== null && refused.length === 0) ? null : (
        <View key="ais" style={styles.section}>
          <VaultSectionLabel>{people !== null ? "AIs told no" : "AIs that can use it"}</VaultSectionLabel>
          {people === null && proxy.clients.length === 0 && refused.length === 0 ? <Text variant="hint">{vaultNoClientsLine(proxy)}</Text> : null}
          {(people !== null ? [] : proxy.clients).map((client) => (
            <View key={`${client.by ?? ""}-${client.id}`} style={styles.ai}>
              <View style={styles.flex}>
                <Text variant="rowTitle">{client.name ?? "An AI"}</Text>
                <Text variant="rowSub">{vaultClientLine(client, proxy.uses, now)}</Text>
              </View>
              <CutButton label="Cut off" disabled={busy} style={{ alignSelf: "center" }} testID={`vault-cut-${client.id}`} onPress={() => onCutOff(entry.entryId, client.id)} />
            </View>
          ))}
          {refused.map((no) => (
            <View key={`${no.by ?? ""}-${no.id}`} style={styles.ai}>
              <View style={styles.flex}>
                <Text variant="rowTitle" style={styles.mutedText}>
                  {whoseAI(no)}
                </Text>
                <Text variant="rowSub">{vaultRefusedLine(no, now)}</Text>
              </View>
              {no.mine === false ? null : (
                <Button
                  kind="quiet"
                  size="sm"
                  label="Allow"
                  disabled={busy}
                  style={{ alignSelf: "center" }}
                  testID={`vault-allow-${no.id}`}
                  onPress={() => onAllow(entry.entryId, no.id)}
                />
              )}
            </View>
          ))}
        </View>
      )}
      {editing || proxy === null ? null : (
        <View key="last" style={styles.section}>
          <VaultSectionLabel>Last used</VaultSectionLabel>
          <Text variant="rowSub" style={styles.sentence} testID="vault-last-used">
            {lastUsed ?? "No AI has used it yet."}
          </Text>
        </View>
      )}
      {!editing && proxy !== null && proxy.clients.length > 0 ? (
        <View key="cut" style={styles.actions}>
          <Button
            kind="quiet"
            size="sm"
            label={manage ? "Cut off every AI" : "Cut off all your AIs"}
            disabled={busy}
            testID={`vault-cut-all-${entry.entryId}`}
            onPress={() => onCutOff(entry.entryId)}
          />
        </View>
      ) : null}
      {editing || onHandBack === undefined ? null : handingBack ? (
        <View key="hand-back" style={styles.section}>
          <Text variant="rowTitle" style={styles.oneWay}>
            You and your AIs lose the key now. Only {entry.givenBy ?? "whoever saved it"} can give it to you again.
          </Text>
          <View style={styles.actions}>
            <Button kind="primary" tone="danger" size="sm" label="Give it back" disabled={busy} testID="vault-hand-back-yes" onPress={onHandBack} />
            <Button kind="quiet" size="sm" label="Keep" disabled={busy} onPress={() => setHandingBack(false)} />
          </View>
        </View>
      ) : (
        <View key="hand-back" style={styles.actions}>
          <TextLink label="Give it back" disabled={busy} testID="vault-hand-back" onPress={() => setHandingBack(true)} />
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    frame: { gap: 12 },
    head: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 32 },
    headTitle: { flex: 1, minWidth: 0, color: colors.text },
    // Side by side, when the panel is dragged wide: the list, a hairline, the key.
    split: { flexDirection: "row", alignItems: "stretch", gap: 0, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    listSide: { flex: 1, paddingTop: 10, paddingRight: 14 },
    detailSide: { flex: 1.15, paddingTop: 10, paddingLeft: 18, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    list: { marginHorizontal: -8 },
    // The filter in force is circled in pencil (owner, 2026-11-04, `sketch/`).
    filters: { flexDirection: "row", flexWrap: "wrap", gap: 2, marginBottom: 6, paddingHorizontal: 2 },
    chip: { paddingVertical: 5, paddingHorizontal: 10 },
    chipText: { color: colors.text2 },
    chipOnText: { color: colors.text, fontWeight: "600" },
    // A flat row: no box, no fill, a hairline under it. Its status words sit at the right.
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 9,
      paddingHorizontal: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
    // Where you are: the picked key's name in the link blue, and nothing else.
    nameOn: { color: colors.accentText },
    rowQuiet: { opacity: 0.75 },
    detail: { gap: 0 },
    // A group: a hairline above it and a sentence-case label, 18 above and 4 below the label.
    section: { gap: 4, marginTop: 18, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    ai: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    },
    mutedText: { color: colors.muted },
    sentence: { color: colors.text },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 10 },
    oneWay: { color: colors.critText, fontWeight: "700" },
    flex: { flex: 1, minWidth: 0 },
  });
