/**
 * Computers (the right rail's side panel; the owner, 2026-12-24: "do option
 * A"): the computers of the open shared workspace, or else of the person's own, one row each with its name,
 * one plain sentence and its status in words. Pressing a row opens it under
 * itself with one question, "When can bots use this computer?", and for its
 * own owner one more, "Whose bots?", and with "Only mine" and the switch
 * `bots.dedicated-computers` a last one, "Kept just for bots?". Each answer saves at once. Everything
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
import { StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { EmptyState } from "../../design/components/EmptyState";
import { Icon } from "../../design/components/Icon";
import { ListGroup, ListRow, RowFact } from "../../design/components/ListRow";
import { Reveal } from "../../design/components/Reveal";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../design/theme";
import { leading, space, touchType } from "../../design/tokens";
import type { Machine, MachineValues } from "../../tex/page/texMachineTypes";
import type { ThisMac } from "../../tex/page/useThisMac";
import { ComputerDetail } from "./ComputerDetail";
import { ComputersAdd } from "./ComputersAdd";
import type { ComputersActions } from "./computersActions";
import { addedLine, computerSentence, computerStatus, computersCountLine, sharedEmptyLine, sharedLine } from "./computersFormat";

/** How often the open panel reads the list again: a computer coming online shows by itself. */
export const COMPUTERS_POLL_MS = 5_000;

type Listed = { kind: "wait" } | { kind: "ok"; machines: Machine[] } | { kind: "notYours" } | { kind: "failed" };

export function ComputersList({
  actions,
  thisMac = null,
  offerKept = false,
  sharedName,
  onOpenSettings,
  pollMs = COMPUTERS_POLL_MS,
  startAt,
}: {
  actions: ComputersActions;
  /** "Let Tex use this Mac", inside the Mac app; null anywhere else, and then no switch is drawn. */
  thisMac?: ThisMac | null;
  /** The reader may say a computer is only for their bots. */
  offerKept?: boolean;
  /** The shared workspace these computers work for, said on the panel; absent on the person's own. */
  sharedName?: string;
  /** Open a computer's full page. Absent draws no "All settings". */
  onOpenSettings?: (machineId: string) => void;
  /** 0 never reads again by itself (tests). */
  pollMs?: number;
  /** Previews: open on Add, or with one computer's row open. */
  startAt?: { add?: boolean; open?: string };
}) {
  const styles = useThemedStyles(makeStyles);
  const [listed, setListed] = useState<Listed>({ kind: "wait" });
  const [open, setOpen] = useState<string | null>(startAt?.open ?? null);
  const [adding, setAdding] = useState(startAt?.add === true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** An answer just picked, shown at once while it saves; dropped when the list is read again. */
  const [picked, setPicked] = useState<Record<string, MachineValues>>({});
  /** This person has had a computer here, as far as this panel has seen: an empty list is then "No computers", never "yet". */
  const [hadOne, setHadOne] = useState(false);
  const acting = useRef(actions);
  acting.current = actions;

  /** Reads the list; answers the computers read, or null when they couldn't be. */
  const read = useCallback(async (): Promise<Machine[] | null> => {
    const next = await acting.current.machines().catch(() => ({ kind: "failed" as const }));
    setListed((now) => {
      if (next.kind === "ok") return { kind: "ok", machines: next.value.machines };
      // A read that failed keeps what was last read: an absence is a claim.
      if (next.kind === "failed" && now.kind === "ok") return now;
      return { kind: next.kind };
    });
    if (next.kind !== "ok") return null;
    if (next.value.machines.length > 0) setHadOne(true);
    return next.value.machines;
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
      setHadOne(true);
      setNotice(`Disconnected ${m.name}. Nothing runs there now.`);
    } else setProblem("That didn't go through. Try again.");
    await read();
    setBusy(false);
  };

  /** A waiting computer's yes or no, from its own row: the same action Add sends, on the code the computer carries. */
  const answer = async (m: Machine, approve: boolean) => {
    if (m.code === undefined) return;
    setProblem(null);
    setNotice(null);
    setBusy(true);
    const result = await acting.current.act({ type: "machine.pair", code: m.code, approve }).catch(() => ({ ok: false }));
    if (!result.ok) setProblem("That didn't go through. The code may have run out. Run the command there again for a new one.");
    const now = await read();
    if (result.ok) {
      setOpen(null);
      setNotice(approve ? addedLine(m.name, now) : `Declined ${m.name}.`);
    }
    setBusy(false);
  };

  // The gateway has no computers to offer here: nothing is said about them at all.
  if (listed.kind === "notYours") return null;

  if (adding)
    return (
      <ComputersAdd
        actions={actions}
        thisMac={thisMac}
        {...(sharedName === undefined ? {} : { sharedName })}
        onBack={() => setAdding(false)}
        onDone={(done) => {
          setAdding(false);
          // What is said about a computer just added waits for the list, so the two never disagree.
          if (done.added === undefined) setNotice(done.line);
          void read().then((now) => (done.added === undefined ? undefined : setNotice(addedLine(done.added, now))));
        }}
      />
    );

  const add = () => {
    setNotice(null);
    setProblem(null);
    setAdding(true);
  };
  const machines = listed.kind === "ok" ? listed.machines.map((m) => ({ ...m, ...picked[m.id] }) as Machine) : [];

  // Somebody who has never had one gets the empty page and its one next step. After a disconnect or a decline the list
  // is empty too, and says so plainly under what just happened: "yet" there would contradict the line above it.
  if (listed.kind === "ok" && machines.length === 0 && !hadOne && notice === null && problem === null)
    return (
      <View style={styles.frame} testID="computers-empty">
        <EmptyState
          icon="laptop"
          headline="No computers yet"
          detail={sharedName === undefined ? "Add one so your bots can work on it." : sharedEmptyLine(sharedName)}
          action={{ label: "Add a computer", onPress: add, testID: "computers-add" }}
        />
      </View>
    );

  // One solid button a view: while a waiting computer's own yes is open, that yes is the solid one.
  const asking = machines.some((m) => m.id === open && m.state === "pending" && m.code !== undefined);

  return (
    <View style={styles.frame} testID="computers-list">
      <View style={styles.head}>
        {/* The count line is the panel's head, as the Vault's is. Never a zero before the answer arrives. */}
        <Text variant={machines.length > 0 ? "paneTitle" : "hint"} numberOfLines={1} style={machines.length > 0 ? styles.headTitle : styles.flex} testID="computers-count">
          {machines.length > 0 ? computersCountLine(machines.length) : listed.kind === "wait" ? "Reading…" : "Computers your bots can work on"}
        </Text>
        <Button
          kind={asking ? "quiet" : "primary"}
          size="sm"
          label="Add"
          accessibilityLabel="Add a computer"
          icon={({ size, color }) => <Icon name="plus" size={size} color={color} />}
          disabled={busy}
          testID="computers-add"
          onPress={add}
        />
      </View>
      {sharedName !== undefined ? (
        <Text variant="rowSub" testID="computers-shared">
          {sharedLine(sharedName)}
        </Text>
      ) : null}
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
      {listed.kind === "ok" && machines.length === 0 ? (
        <Text variant="hint" testID="computers-none">
          No computers
        </Text>
      ) : null}
      <ListGroup>
        {machines.map((m) => {
          const status = computerStatus(m);
          const isOpen = open === m.id;
          return (
            <View key={m.id}>
              {/* The shared list row, as the Vault's: its drawn icon, the name with one fact under it, its status in
                  words at the end, and the highlighter behind the name of the one that is open. */}
              <ListRow
                icon="laptop"
                title={m.name}
                oneLine
                // Its one sentence is the row's news, so it is never cut: a second line when the panel is narrow.
                sub={
                  <RowFact wrap testID={`computer-line-${m.id}`}>
                    {computerSentence(m)}
                  </RowFact>
                }
                // No arrow at its end: the name needs the room, and the mock draws none. The highlighter says which is open.
                picked={isOpen}
                label={`${m.name}, ${status.words}`}
                onPress={() => setOpen(isOpen ? null : m.id)}
                testID={`computer-row-${m.id}`}
                side={
                  <StatusWords tone={status.tone} numberOfLines={1} testID={`computer-status-${m.id}`}>
                    {status.words}
                  </StatusWords>
                }
              />
              <Reveal open={isOpen}>
                {isOpen ? (
                  <ComputerDetail
                    machine={m}
                    busy={busy}
                    offerKept={offerKept}
                    onSet={(values) => void set(m.id, values)}
                    onAnswer={(approve) => void answer(m, approve)}
                    onAdd={add}
                    onDisconnect={() => void disconnect(m)}
                    onOpenSettings={onOpenSettings === undefined ? undefined : () => onOpenSettings(m.id)}
                  />
                ) : null}
              </Reveal>
            </View>
          );
        })}
      </ListGroup>
    </View>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    frame: { gap: space.x3 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: space.x8 },
    // The panel is narrow, so its title is the scale's second size, as the Vault's count line is, on the title's own leading.
    headTitle: { flex: 1, minWidth: 0, fontSize: touchType.h3, lineHeight: leading(touchType.h3, 1.2) },
    failed: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2 },
    flex: { flex: 1, minWidth: 0 },
  });
