import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { OwnerFace } from "../../console/files/folderPage/Glyphs";
import { ownerLabel, type ItemActions } from "../../console/files/folderPage/items";
import { folderStatuses, groupOfStatus } from "../../console/files/folderPage/statuses";
import { groupWordsTone } from "../../console/files/folderPage/StatusPill";
import { faceFor } from "../../console/files/folderPage/taskFace";
import { groupLabel } from "../../console/files/listBlock/words";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { ConflictDialog } from "./ConflictDialog";
import { WaitingSign } from "./WaitingSign";
import type { Say } from "./conflicts";
import type { FieldValue, PropertyChange } from "./propertyChanges";
import { firstChanges, useWaitingChanges } from "./useWaitingChanges";
import type { FolderPageHost } from "../../console/files/folderPage/FolderPageEntry";
import type { WaitingSource } from "./waitingLists";

type Display = Partial<Pick<ItemActions, "owners" | "faceOf" | "toneOf">>;

// The exact picked word matters here: two statuses can both read "On track".
export function waitingWords(display: Display = {}) {
  const say: Say = (key, value) => {
    if (value === null) return "Not set";
    const text = typeof value === "string" ? value : value.join(", ");
    if (key === "status") return groupLabel(key, text);
    return isolateForDisplay(key === "owner" ? ownerLabel(display.owners, text) : text);
  };
  function mark(key: string, value: FieldValue, type: { fontSize: number; lineHeight: number }) {
    if (typeof value !== "string") return null;
    if (key === "status") {
      const tone = display.toneOf?.(value) ?? groupOfStatus(value, folderStatuses("", []).list) ?? "unplaced";
      return <StatusWords tone={value === "" ? "quiet" : groupWordsTone(tone)} textStyle={type}>{say(key, value)}</StatusWords>;
    }
    if (key !== "owner") return null;
    return (
      <View style={styles.owner}>
        <OwnerFace face={faceFor(display, value)} />
        <Text style={[styles.name, type]}>{say(key, value)}</Text>
      </View>
    );
  }
  return { say, mark };
}

type Answer = WaitingSource["waiting"]["answer"];
type Question = ReturnType<typeof waitingWords> & { change: PropertyChange; title: string };
type Layout = "list" | "card";
type RowQuestion = Question & { target: string };
const Rows = createContext<{
  targets: Map<string, HTMLElement>;
  fieldFor: FieldLookup;
  choose(question: RowQuestion): void;
  answer: Answer;
} | null>(null);

type FieldLookup = (path: string) => PropertyChange | undefined;

// Sheet and list share the same snapshot objects. Keep the visible row’s
// presentation with that snapshot, without persisting names or faces.
const visible = new WeakMap<PropertyChange, Question>();
export function sheetQuestion(change: PropertyChange, title: string): Question {
  return visible.get(change) ?? { ...waitingWords(), change, title };
}

export function withWaitingRows(page: FolderPageHost | undefined, fieldFor: FieldLookup | undefined, children: ReactNode) {
  const waiting = (page?.source as Partial<WaitingSource> | undefined)?.waiting;
  // The source can arrive after the first draw. Keep the same parent while it loads.
  return <WaitingRows fieldFor={fieldFor} workspaceId={page?.workspaceId} answer={waiting?.answer}>{children}</WaitingRows>;
}

/** One queue lookup and one dialog for the page, including nested rows and board lanes. */
export function WaitingRows({ workspaceId, answer, children, fieldFor }: {
  fieldFor?: FieldLookup;
  workspaceId?: string;
  answer?: Answer;
  children: ReactNode;
}) {
  const workspace = answer ? workspaceId : undefined;
  const changes = useWaitingChanges(workspace);
  const [question, choose] = useState<RowQuestion | null>(null);
  const targets = useMemo(() => new Map<string, HTMLElement>(), [workspace]);
  // Reset just the question on a workspace switch, before showing the next list.
  const [previous, setPrevious] = useState(workspace);
  if (previous !== workspace) {
    setPrevious(workspace);
    choose(null);
  }
  const lookup = useMemo(() => {
    if (fieldFor) return fieldFor;
    const byPath = new Map(firstChanges(changes).map(change => [change.path, change]));
    return (path: string) => byPath.get(path);
  }, [changes, fieldFor]);
  const asking = question !== null && changes.some(change => change.id === question.change.id &&
    change.theirs !== undefined && change.refused === undefined);
  // Resolve the path after React commits the new lanes and releases the
  // dialog's focus trap. The original card may already be gone.
  const returnTo = useRef<string | null>(null);
  useEffect(() => {
    if (question && asking) {
      returnTo.current = question.target;
      return;
    }
    const key = returnTo.current;
    returnTo.current = null;
    if (question) choose(null);
    if (!key || typeof document === "undefined") return;
    const restore = () => {
      if (document.activeElement === document.body) targets.get(key)?.focus({ preventScroll: true });
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [question, asking, targets]);
  return (
    <Rows.Provider value={workspace && answer ? { fieldFor: lookup, choose, answer, targets } : null}>
      {children}
      {answer && question && asking ? (
        <ConflictDialog {...question} onAnswer={which => answer(question.change, which)} onClose={() => choose(null)} />
      ) : null}
    </Rows.Provider>
  );
}

// Keep the link registered even after its last sign disappears. Sorting
// or changing lanes can replace it in a later commit, after the answer.
export function useWaitingTarget(path: string | undefined, layout: Layout, attach?: (node: unknown) => void) {
  const targets = useContext(Rows)?.targets;
  return useMemo(() => {
    let link: HTMLElement | null = null;
    const key = layout + ":" + path;
    return (node: View | null) => {
      attach?.(node);
      if (!targets || !path || typeof HTMLElement === "undefined") return;
      if (link && targets.get(key) === link) targets.delete(key);
      if (link && document.activeElement === link) {
        queueMicrotask(() => {
          if (document.activeElement === document.body) targets.get(key)?.focus({ preventScroll: true });
        });
      }
      link = node instanceof HTMLElement ? (layout === "list" ? node.querySelector<HTMLElement>('[role="link"], [role="button"]') : node) : null;
      if (link) targets.set(key, link);
    };
  }, [attach, layout, path, targets]);
}

export function useWaitingRow(path: string | undefined, title: string, display?: Display, layout: Layout = "card") {
  const rows = useContext(Rows);
  const change = path === undefined ? undefined : rows?.fieldFor(path);
  useEffect(() => {
    if (!change) return;
    const question = { ...waitingWords(display), change, title };
    visible.set(change, question);
    return () => { if (visible.get(change) === question) visible.delete(change); };
  }, [change, title, display]);
  if (!rows || !change) return null;
  const words = waitingWords(display);
  const target = layout + ":" + path;
  const focusOrigin = () => rows.targets.get(target)?.focus({ preventScroll: true });
  return {
    sync: change.refused !== undefined ? "unsaved" as const : change.theirs !== undefined ? "conflict" as const : "queued" as const,
    sign: <WaitingSign listRow={layout === "list"} change={change} title={title} say={words.say}
      onChoose={() => {
        focusOrigin();
        rows.choose({ change, title, target, ...words });
      }}
      onDismiss={() => {
        focusOrigin();
        void rows.answer(change, "theirs").catch(() => {});
      }} />,
  };
}

const styles = StyleSheet.create({
  owner: { flexDirection: "row", gap: space.x2, alignItems: "center" },
  name: { flexShrink: 1 },
});
