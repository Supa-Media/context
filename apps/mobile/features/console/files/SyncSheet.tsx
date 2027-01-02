import { ConflictDialog } from "../../offline/changes/ConflictDialog";
import { sheetQuestion } from "../../offline/changes/WaitingRow";
import { useWaitingAnswer } from "../../offline/changes/useWaitingChanges";
import type { PropertyChange } from "../../offline/changes/propertyChanges";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, PressRow } from "../../design/components/Button";
import { statusForTone } from "../../design/components/Pill";
import { StatusIcon } from "../../design/components/StatusWords";
import { FocusRing } from "../../design/components/FocusRing";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { layout, radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors, type Shadows } from "../../design/theme";
import type { SyncFacts } from "../../offline/copy";
import { baseName, displayName, displayPath, parentPath } from "./paths";
import { describeSyncMark, type OpRow as QueuedOp, type PendingMarks } from "./pendingMarks";
import { compactSync, syncSheetSections, type StatusSegment, type SyncSheetSection } from "./status";
import { SyncMarkDot, withSyncMark } from "./SyncMarkDot";
import { mirrorSheetSection } from "../../offline/mirrorCopy";
import { OlderEditLost, OlderEditRows } from "./olderEdits/OlderEditRows";
import type { OlderEditsView } from "./olderEdits/useOlderEditsState";
import { DownloadsSection, useDownloadRows } from "./Downloads";

/**
 * Sync, on a phone: a pill in the header and a sheet behind it.
 *
 * ## Why this exists
 *
 * Everything the offline layer knows was said in one place — the status strip
 * along the bottom of a pointer layout — and **a phone has no status strip**:
 * `frame.ts` answers `statusBar: false` at compact, because the bottom edge is
 * the thumb's toolbar and a screen with both is 28pt of chrome saying nothing.
 * The per-note `SaveMark` was pointer-only too. So somebody on a train, which
 * is the case the whole offline layer was built for, was told nothing about
 * the connection, nothing about the three notes waiting to go, and nothing
 * about the one that had been parked for them — until they scrolled to the foot
 * of a note and read its last line.
 *
 * ## The same three states, from the same functions
 *
 * The pill is `compactSync`, which is `syncSegments` — the strip's own first
 * two segments — plus the open note's `saveChip` in its loud states. So it is
 * **absent** in exactly the states the strip is silent in: online with nothing
 * waiting, and while the platform has not said whether it is online. It is
 * `crit` whenever anything behind it is, because a conflict never sorts itself
 * out and a waiting write always does (`queueLine`).
 *
 * The sheet is `syncSheetSections`: the sentences are `copy.ts`'s, and where
 * the strip can name three notes in a line, the sheet lists every one of them
 * as a row that opens it — which is how a waiting write is checked and a parked
 * one is answered.
 */
export function SyncPill({
  sync,
  save,
  onPress,
}: {
  sync: SyncFacts | undefined;
  /** The open note's `saveChip`, or `null` with nothing open. */
  save: StatusSegment | null;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const pill = compactSync(sync, save);
  // How much is downloaded is the line under Notes now (2026-10-18), not a pill here.
  if (pill === null) return null;

  return (
    <PressRow
      accessibilityLabel={`${pill.label}. Show sync details`}
      onPress={onPress}
      radius={radii.pill}
      /*
        Its own floating capsule, the same surface and shadow as the account
        mark and the trailing group it sits between — chrome lying on the note,
        not a tinted wash lying on body text. Only the icon carries the tone; a warn-washed pill over a paragraph is legible on neither
        palette.
      */
      style={styles.pill}
      hoverStyle={styles.pillHover}
      testID="sync-pill"
    >
      <StatusIcon tone={statusForTone(pill.tone)} />
      <Text
        variant="pill"
        numberOfLines={1}
        style={styles.pillText}
      >
        {pill.text}
      </Text>
    </PressRow>
  );
}

export function SyncSheet({
  sync,
  save,
  contexts,
  pending,
  older,
  onOpen,
  onAnswer,
  onDismiss,
}: {
  sync: SyncFacts | undefined;
  save: StatusSegment | null;
  /** Every workspace, for the Downloads block. */
  contexts?: readonly { id: string; slug: string }[];
  pending: PendingMarks;
  older?: OlderEditsView;
  onOpen: (path: string) => void;
  /** A person's answer to a parked op — `FileBrowser.answerOp`. */
  onAnswer?: (id: string, answer: "override" | "retry" | "discard") => void;
  onDismiss: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const answer = useWaitingAnswer(pending.workspaceId);
  const [question, choose] = useState<ReturnType<typeof sheetQuestion> & { path: string } | null>(null);
  const notes = useRef(new Map<string, View>());
  const sheet = useRef<View>(null);
  const returnTo = useRef<(string | null)[]>([]);
  function select(path: string) {
    const change = pending.fieldFor?.(path);
    if (change?.refused !== undefined) {
      focusAfter(path);
      void answer(change, "theirs").catch(() => {});
    } else if (change?.theirs !== undefined) {
      returnTo.current = [path];
      choose({ path, ...sheetQuestion(change, pending.labelFor?.(path) ?? displayName(baseName(path))) });
    } else onOpen(path);
  }
  /*
    The mirror's line last: how much of this context is on the device. Quiet
    unless the device is offline with part of it missing — `mirrorCopy.ts` —
    and never on its own a reason for the pill that opens this sheet.
  */
  const downloads = useDownloadRows(contexts);
  const lost = older?.lost === true;
  const sections = [
    ...syncSheetSections(sync, pending, save),
    // The Downloads block says the same per workspace, with the choice beside it.
    ...(downloads.length > 0 ? [] : mirrorSheetSection(sync, Date.now())),
  ];

  /*
    A sheet about nothing closes itself — the queue draining while it is open
    is the ordinary way that happens, and it is good news. A sheet with nothing in it is a dead end
    whose only way out is a scrim somebody has to guess at.
  */
  useEffect(() => {
    if (sections.length === 0 && downloads.length === 0 && !lost) onDismiss();
  }, [sections.length, downloads.length, lost, onDismiss]);

  // Answering replaces the dialog with a fresh sheet. Remember paths, not
  // elements that disappear with the sheet. Prefer the next line in reading order.
  const asking = question && pending.fieldFor?.(question.path)?.id === question.change.id;
  function focusAfter(path: string) {
    const paths = sections.flatMap(section => section.paths);
    const index = paths.indexOf(path);
    returnTo.current = [...paths.slice(index + 1), ...paths.slice(0, index).reverse(), null, path];
    if (!asking) restoreFocus();
  }
  function restoreFocus() {
    for (const path of returnTo.current) {
      // A pending operation or download may be the only control left.
      let line: { focus(): void } | undefined;
      if (path !== null) line = notes.current.get(path);
      else if (typeof HTMLElement !== "undefined" && sheet.current instanceof HTMLElement) {
        const controls = sheet.current.querySelectorAll<HTMLElement>('[role="button"]:not([aria-disabled="true"])');
        const rows = new Set<unknown>(notes.current.values());
        line = Array.from(controls).find(control => !rows.has(control));
      }
      if (line) {
        line.focus();
        break;
      }
    }
    returnTo.current = [];
  }
  useEffect(() => {
    if (!asking && returnTo.current.length) restoreFocus();
  });

  if (question && asking) {
    return <ConflictDialog {...question}
      onAnswer={which => {
        focusAfter(question.path);
        return answer(question.change, which);
      }} onClose={() => choose(null)} />;
  }
  return (
    <Modal aria-label="Sync" transparent animationType="slide" visible onRequestClose={onDismiss}>
      <Pressable tabIndex={-1} style={styles.scrim} accessibilityLabel="Close sync details" onPress={onDismiss}>
        {/* Swallow presses inside the sheet so only the scrim dismisses it. */}
        <Pressable
          tabIndex={-1}
          style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}
          onPress={() => {}}
          accessibilityLabel="Sync"
          ref={sheet}
          testID="sync-sheet"
        >
          <View style={styles.grabber} aria-hidden />
          <Text variant="railHead" role="heading" aria-level={2} style={styles.sheetHead}>
            {sections.length === 0 && !lost ? "Downloads" : "Sync"}
          </Text>
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {lost ? <OlderEditLost /> : null}
            {sections.map((section) => (
              <Section
                key={section.id}
                section={section}
                pending={pending}
                older={older}
                onOpen={onOpen}
                notes={notes.current}
                onNote={select}
                onAnswer={onAnswer}
                onDismiss={onDismiss}
              />
            ))}
            <DownloadsSection rows={downloads} />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Section({
  notes,
  onNote,
  section,
  pending,
  older,
  onOpen,
  onAnswer,
  onDismiss,
}: {
  notes: Map<string, View>;
  onNote: (path: string) => void;
  section: SyncSheetSection;
  pending: PendingMarks;
  older?: OlderEditsView;
  onOpen: (path: string) => void;
  onAnswer?: (id: string, answer: "override" | "retry" | "discard") => void;
  onDismiss: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  /*
    The queued renames, moves, deletes and new folders, in the block their
    state belongs to: waiting ones under "waiting to sync", parked ones under
    the block that says somebody is needed — with the answers right on the row,
    because a delete has no note to open and answer from.
  */
  const ops = (pending.operations ?? []).filter((op) =>
    section.id === "stuck" ? op.mark === "conflict" : section.id === "waiting" ? op.mark === "queued" : false,
  );
  return (
    <View style={styles.section} testID={`sync-section-${section.id}`}>
      <View style={styles.sectionHead}>
        <StatusIcon tone={section.tone === "quiet" ? "quiet" : statusForTone(section.tone)} />
        <Text
          variant="rowTitle"
          style={
            section.id === "stuck" ? styles.queueText : section.tone === "crit"
              ? styles.critText
              : section.tone === "warn"
                ? styles.warnText
                : undefined
          }
        >
          {section.text}
        </Text>
      </View>
      {section.detail === "" ? null : (
        <Text variant="meta" style={styles.detail}>
          {section.detail}
        </Text>
      )}
      {section.id === "older" && older !== undefined ? <OlderEditRows older={older} onOpened={onDismiss} /> : null}
      {section.paths.map((path) => (
        <NoteRow
          notes={notes}
          key={path}
          path={path}
          field={pending.fieldFor?.(path)}
          label={pending.labelFor?.(path) ?? null}
          mark={pending.stateFor(path)}
          onPress={() => onNote(path)}
        />
      ))}
      {ops.map((op) => (
        <OperationRow
          key={op.id}
          op={op}
          onOpen={op.open === undefined ? undefined : () => onOpen(op.open!)}
          onAnswer={onAnswer}
        />
      ))}
    </View>
  );
}

const ANSWER_LABELS = {
  override: "Do it anyway",
  retry: "Try again",
  discard: "Discard",
} as const;

/**
 * One queued op: "Rename plan → plan-2026 · waiting to sync". Pressing the text
 * opens what it left behind, where there is something; a parked one carries
 * its answers as buttons. Discard takes the op back — the note stays as the
 * bucket has it — and is never offered on one that is simply waiting: that is
 * the undo the toast offered, and a button here would be a way to cancel a
 * rename that is already on the wire.
 */
function OperationRow({
  op,
  onOpen,
  onAnswer,
}: {
  op: QueuedOp;
  onOpen?: () => void;
  onAnswer?: (id: string, answer: "override" | "retry" | "discard") => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const status = describeSyncMark(op.mark);
  return (
    <View style={styles.opRow} testID={`sync-op-${op.id}`}>
      <Pressable
        role={onOpen === undefined ? undefined : "button"}
        accessibilityLabel={`${op.text} · ${status}`}
        onPress={onOpen}
        disabled={onOpen === undefined}
        style={styles.opText}
      >
        <Icon name="file" size={17} />
        <View style={styles.rowText}>
          <Text variant="rowTitle" numberOfLines={2}>
            {`${op.text} · ${status}`}
          </Text>
          {op.detail === undefined ? null : (
            <Text variant="rowSub" numberOfLines={3}>
              {op.detail}
            </Text>
          )}
        </View>
        <SyncMarkDot mark={op.mark} />
      </Pressable>
      {onAnswer === undefined || op.answers.length === 0 ? null : (
        <View style={styles.answers}>
          {op.answers.map((answer) => (
            <Button
              key={answer}
              label={ANSWER_LABELS[answer]}
              variant={answer === "discard" ? "danger" : "mini"}
              accessibilityLabel={`${ANSWER_LABELS[answer]}: ${op.text}`}
              onPress={() => onAnswer(op.id, answer)}
              testID={`sync-op-${op.id}-${answer}`}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/** A parked field is answered here, without opening the note. */
function NoteRow({
  notes,
  field,
  path,
  label,
  mark,
  onPress,
}: {
  notes: Map<string, View>;
  field?: PropertyChange;
  path: string;
  /** "New note: Groceries" for a note that exists only on this device. */
  label: string | null;
  mark: ReturnType<PendingMarks["stateFor"]>;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const folder = parentPath(path);
  const action = field?.refused !== undefined ? "Dismiss" : field?.theirs !== undefined ? "Choose" : "Open";
  const fallback = label ?? displayName(baseName(path));
  const name = field ? sheetQuestion(field, fallback).title : fallback;

  return (
    <Pressable
      role="button"
      ref={line => {
        if (line) notes.set(path, line);
        else notes.delete(path);
      }}
      accessibilityLabel={withSyncMark(`${action} ${name}`, mark)}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={styles.row}
      testID={`sync-note-${path}`}
    >
      <Icon name="file" size={17} />
      <View style={styles.rowText}>
        <Text variant="rowTitle" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="rowSub" numberOfLines={1}>
          {folder === "" ? "in your context root" : displayPath(folder)}
        </Text>
      </View>
      {action !== "Open" ? <Text variant="rowSub" style={styles.action}>{action}</Text>
        : mark === null ? null : <SyncMarkDot mark={mark} />}
      <FocusRing visible={focused} radius={radii.md} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) => StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.x2,
    minHeight: layout.chromeButton,
    minWidth: 0,
    flexShrink: 1,
    paddingHorizontal: space.x3,
    borderRadius: radii.pill,
    backgroundColor: colors.chrome,
    boxShadow: shadows.floating,
  },
  pillHover: { backgroundColor: colors.surface3 },
  pillText: { flexShrink: 1, minWidth: 0, color: colors.text },
  action: { color: colors.accent },
  warnText: { color: colors.warnText },
  critText: { color: colors.critText },
  queueText: { color: colors.text },

  scrim: {
    flexGrow: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  sheet: {
    paddingTop: 8,
    paddingHorizontal: 12,
    borderTopLeftRadius: radii.floating,
    borderTopRightRadius: radii.floating,
    borderTopWidth: 1,
    borderTopColor: colors.lineStrong,
    backgroundColor: colors.surface,
    maxHeight: "70%",
    /*
      A phone's width, centred, on a pointer layout — the same sheet rising from
      the bottom edge rather than a second, desktop-only surface with its own
      copy of the rows and answers. Narrower than this, it is the full width it
      always was.
    */
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    boxShadow: shadows.rising,
  },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.lineStrong,
    marginBottom: 10,
  },
  sheetHead: { paddingHorizontal: 4, paddingBottom: 6 },
  list: { flexGrow: 0, flexShrink: 1 },
  listContent: { gap: space.x4, paddingBottom: 4 },

  section: { gap: 4 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingHorizontal: 4 },
  detail: { paddingHorizontal: 4, color: colors.muted },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radii.md,
  },
  rowText: { flexGrow: 1, flexShrink: 1 },
  opRow: { gap: 6, paddingVertical: 4 },
  opText: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 10,
  },
  answers: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, paddingLeft: 37 },
});
