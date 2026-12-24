/**
 * Computers (the right rail's side panel; the owner, 2026-12-24: "do option
 * A"): the computers of the person's own workspace, one row each with its name,
 * one plain sentence and its status in words. Pressing a row opens it under
 * itself with one question, "When can bots use this computer?", and for its
 * own owner one more, "Whose bots?". Each answer saves at once. Everything
 * finer stays on the computer's full page, one link away
 * (docs/decisions/app-and-console/computers.md).
 *
 * Two patterns, each the guide's own: a computer opens under its row (`Reveal`;
 * section 4: "what a row needs opens under it: a field, a short list, a
 * confirm"), so the list stays where it is; Add has fields, so it takes the
 * list's place with one row back (the Vault's `VaultBackRow`; section 5:
 * anything with fields is its own page with Back).
 *
 * Drawn from `actions`, so a test and the offline fixture hand it fakes.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { EmptyState } from "../../design/components/EmptyState";
import { Icon } from "../../design/components/Icon";
import { Reveal } from "../../design/components/Reveal";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { space, touchType } from "../../design/tokens";
import type { Machine, MachineValues } from "../../tex/page/texMachineTypes";
import type { ThisMac } from "../../tex/page/useThisMac";
import { ComputerDetail } from "./ComputerDetail";
import { ComputersAdd } from "./ComputersAdd";
import type { ComputersActions } from "./computersActions";
import { computerSentence, computerStatus, computersCountLine } from "./computersFormat";

/** How often the open panel reads the list again: a computer coming online shows by itself. */
export const COMPUTERS_POLL_MS = 5_000;

type Listed = { kind: "wait" } | { kind: "ok"; machines: Machine[] } | { kind: "notYours" } | { kind: "failed" };

export function ComputersList({
  actions,
  thisMac = null,
  onOpenSettings,
  pollMs = COMPUTERS_POLL_MS,
  startAt,
}: {
  actions: ComputersActions;
  /** "Let Tex use this Mac", inside the Mac app; null anywhere else, and then no switch is drawn. */
  thisMac?: ThisMac | null;
  /** Open a computer's full page. Absent draws no "All settings". */
  onOpenSettings?: (machineId: string) => void;
  /** 0 never reads again by itself (tests). */
  pollMs?: number;
  /** Previews: open on Add, or with one computer's row open. */
  startAt?: { add?: boolean; open?: string };
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [listed, setListed] = useState<Listed>({ kind: "wait" });
  const [open, setOpen] = useState<string | null>(startAt?.open ?? null);
  const [adding, setAdding] = useState(startAt?.add === true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** An answer just picked, shown at once while it saves; dropped when the list is read again. */
  const [picked, setPicked] = useState<Record<string, MachineValues>>({});
  const acting = useRef(actions);
  acting.current = actions;

  const read = useCallback(async () => {
    const next = await acting.current.machines().catch(() => ({ kind: "failed" as const }));
    setListed((now) => {
      if (next.kind === "ok") return { kind: "ok", machines: next.value.machines };
      // A read that failed keeps what was last read: an absence is a claim.
      if (next.kind === "failed" && now.kind === "ok") return now;
      return { kind: next.kind };
    });
  }, []);

  // Read on showing, then gently while the panel is up; a hidden window waits.
  useEffect(() => {
    let live = true;
    const tick = () => {
      if (live && (typeof document === "undefined" || document.visibilityState !== "hidden")) void read();
    };
    void read();
    if (pollMs <= 0)
      return () => {
        live = false;
      };
    const timer = setInterval(tick, pollMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [read, pollMs]);

  const set = async (id: string, values: MachineValues) => {
    setProblem(null);
    setNotice(null);
    setPicked((now) => ({ ...now, [id]: { ...now[id], ...values } }));
    setBusy(true);
    const result = await acting.current.act({ type: "machine.set", id, values }).catch(() => ({ ok: false }));
    if (!result.ok) setProblem("That didn't save. Try again.");
    await read();
    setPicked((now) => {
      const { [id]: _done, ...rest } = now;
      return rest;
    });
    setBusy(false);
  };

  const disconnect = async (m: Machine) => {
    setProblem(null);
    setBusy(true);
    const result = await acting.current.act({ type: "machine.disconnect", id: m.id }).catch(() => ({ ok: false }));
    if (result.ok) {
      setOpen(null);
      setNotice(`Disconnected ${m.name}. Nothing runs there now.`);
    } else setProblem("That didn't go through. Try again.");
    await read();
    setBusy(false);
  };

  // The gateway has no computers to offer here: nothing is said about them at all.
  if (listed.kind === "notYours") return null;

  if (adding)
    return (
      <ComputersAdd
        actions={actions}
        thisMac={thisMac}
        onBack={() => setAdding(false)}
        onDone={(line) => {
          setAdding(false);
          setNotice(line);
          void read();
        }}
      />
    );

  const add = () => {
    setNotice(null);
    setProblem(null);
    setAdding(true);
  };
  const machines = listed.kind === "ok" ? listed.machines.map((m) => ({ ...m, ...picked[m.id] }) as Machine) : [];

  if (listed.kind === "ok" && machines.length === 0)
    return (
      <View style={styles.frame} testID="computers-empty">
        {notice !== null ? (
          <Text variant="rowSub" testID="computers-notice">
            {notice}
          </Text>
        ) : null}
        <EmptyState
          icon="laptop"
          headline="No computers yet"
          detail="Add one so your bots can work on it."
          action={{ label: "Add a computer", onPress: add, testID: "computers-add" }}
        />
      </View>
    );

  return (
    <View style={styles.frame} testID="computers-list">
      <View style={styles.head}>
        {/* The count line is the panel's head, as the Vault's is. Never a zero before the answer arrives. */}
        <Text variant={machines.length > 0 ? "paneTitle" : "hint"} style={machines.length > 0 ? styles.headTitle : styles.flex} testID="computers-count">
          {machines.length > 0 ? computersCountLine(machines.length) : listed.kind === "wait" ? "Reading…" : "Computers your bots can work on"}
        </Text>
        <Button
          kind="primary"
          size="sm"
          label="Add"
          accessibilityLabel="Add a computer"
          icon={({ size, color }) => <Icon name="plus" size={size} color={color} />}
          disabled={busy}
          testID="computers-add"
          onPress={add}
        />
      </View>
      {listed.kind === "failed" ? (
        <View style={styles.failed}>
          <Text variant="error" testID="computers-failed">
            Your computers can't be reached right now.
          </Text>
          <TextLink label="Try again" onPress={() => void read()} testID="computers-retry" />
        </View>
      ) : null}
      {problem !== null ? (
        <Text variant="error" testID="computers-problem">
          {problem}
        </Text>
      ) : null}
      {notice !== null ? (
        <Text variant="rowSub" testID="computers-notice">
          {notice}
        </Text>
      ) : null}
      <View style={styles.list}>
        {machines.map((m) => {
          const status = computerStatus(m);
          const isOpen = open === m.id;
          return (
            <View key={m.id} style={styles.item}>
              <Pressable
                accessibilityRole="button"
                aria-expanded={isOpen}
                accessibilityLabel={`${m.name}, ${status.words}`}
                onPress={() => setOpen(isOpen ? null : m.id)}
                style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, hovered && styles.hover]}
                testID={`computer-row-${m.id}`}
              >
                <Icon name="laptop" size={20} color={colors.accent} />
                <View style={styles.flex}>
                  <Text variant="rowTitle" numberOfLines={1} style={isOpen ? styles.nameOn : undefined}>
                    {m.name}
                  </Text>
                  <Text variant="rowSub" numberOfLines={1} testID={`computer-line-${m.id}`}>
                    {computerSentence(m)}
                  </Text>
                </View>
                <StatusWords tone={status.tone} testID={`computer-status-${m.id}`}>
                  {status.words}
                </StatusWords>
              </Pressable>
              <Reveal open={isOpen}>
                {isOpen ? (
                  <ComputerDetail
                    machine={m}
                    busy={busy}
                    onSet={(values) => void set(m.id, values)}
                    onDisconnect={() => void disconnect(m)}
                    onOpenSettings={onOpenSettings === undefined ? undefined : () => onOpenSettings(m.id)}
                  />
                ) : null}
              </Reveal>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    frame: { gap: space.x3 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: space.x8 },
    // The panel is narrow, so its title is the scale's second size, as the Vault's count line is.
    headTitle: { flex: 1, minWidth: 0, color: colors.text, fontSize: touchType.h3, lineHeight: 26 },
    failed: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2 },
    list: { marginHorizontal: -space.x2 },
    // A flat row and what opens under it share one hairline: no box, no fill.
    item: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2, paddingHorizontal: space.x2 },
    hover: { backgroundColor: colors.rowSelected },
    // Where you are: the open computer's name in the link blue, and nothing else.
    nameOn: { color: colors.accentText },
    flex: { flex: 1, minWidth: 0 },
  });
