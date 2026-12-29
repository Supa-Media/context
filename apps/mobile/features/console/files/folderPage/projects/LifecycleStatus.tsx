/**
 * A project's Status section in the side panel (Seyi, 2026-12-07; doc projects/project-lifecycle/about.md
 * in @supa), on for everyone. Drawn to the UI/UX guide (resources/design/ui-guide, sections 2 and 7): no pill,
 * badge, tinted box or coloured dot; a status is plain words with its pencil mark (`StatusWords`), and an open
 * step says when it is due, or "overdue". One line that says what holds the project up, with
 * Approve on it for a waiting approver and the open step's file to open in a new tab, then every step of
 * its `lifecycle.csv` as a line in the panel's own grammar (26pt over a hairline, `meta` words, a 13pt
 * mark): done steps say who and when, the open step says who has it, later steps are dimmed. A step opens
 * to its done-when, approvers, template and prompt. "Edit lifecycle" opens the file in the CSV editor:
 * there is no settings screen of its own (Seyi, 2026-12-07). An open step that waits on a name reaching no inbox says
 * so under the track, "Step waits on X, who has no inbox", with the waiting mark and no chip (Steve Jobs, SUPA-201,
 * 2026-12-09), from the gateway's list (`/files/lifecycle-unknown`).
 */

import { errorWords } from "../../browser/errorWords";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { TextField } from "../../../../design/components/Input";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useEffect, useMemo, useState } from "react";
import type { FolderListSource } from "../../listBlock/model";
import {
  approveStep,
  blockingLine,
  blockStep,
  currentSteps,
  isClosedStep,
  projectPause,
  repairOwner,
  dueWords,
  externalHold,
  lifecycleAt,
  lifecycleCandidates,
  noInboxLines,
  parseLifecycle,
  reasonOf,
  sameName,
  skipStep,
  startLifecycle,
  stepsDone,
  unblockStep,
  waitingOn,
  type LifecycleStep,
  type NoInbox,
} from "./lifecycle";
import { useNearestLifecycle } from "./useNearestLifecycle";
import { StepTrack } from "./StepTrack";

/** What the panel is handed to draw and change a project's lifecycle (`FolderPageHost.lifecycle`). */
export interface ProjectLifecycleHost {
  readonly io: {
    read(path: string): Promise<{ text: string; etag: string }>;
    /** With no `expectedEtag`, a new file (Start lifecycle); else a change to the one read. */
    write(path: string, text: string, expectedEtag?: string): Promise<unknown>;
  };
  /** The viewer's names and handles, to match the `approvers` column; empty for a reader who may not approve. */
  readonly me: readonly string[];
  /**
   * The names open steps of one lifecycle sheet wait on that reach no inbox (SUPA-201), or null where that can't be
   * asked; absent where there is no gateway to ask.
   */
  readonly noInbox?: (path: string) => Promise<readonly NoInbox[] | null>;
}

/** "2026-12-07 10:40 AM ET" as the panel says a time: "10:40 AM Dec 7". */
export function shortAt(at: string): string {
  const found = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)/i.exec(at.trim());
  if (found === null) return at;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(found[2]) - 1] ?? "";
  return `${found[4]!.toUpperCase()} ${month} ${Number(found[3])}`;
}

/** A project's Status section, read from the `lifecycle.csv` in its folder; nothing with no host or no file. */
export function ProjectLifecycle({
  host,
  source,
  project,
  kind,
  status = "",
  onOpen,
  onEdit,
  phone = false,
}: {
  host: ProjectLifecycleHost | undefined;
  source: FolderListSource | undefined;
  project: string;
  kind: "folder" | "note";
  status?: string;
  /** Opens a step's file in a new tab. */
  onOpen: (path: string) => void;
  /** Opens the lifecycle.csv itself, in the CSV editor. */
  onEdit: (path: string) => void;
  /** A phone: each step's line is a 44pt target. */
  phone?: boolean;
}) {
  const candidates = useMemo(() => (host === undefined ? null : lifecycleCandidates(project, kind)), [host, project, kind]);
  const nearest = useNearestLifecycle(source, candidates);
  // What this panel last wrote, shown until the page's own read catches up with it.
  const [wrote, setWrote] = useState<{ path: string; text: string; fromPath: string; from: string | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const read = nearest !== null && nearest.body.kind === "text" ? nearest.body.text : null;
  const shown =
    wrote !== null && nearest !== null && wrote.fromPath === nearest.path && wrote.from === read
      ? { path: wrote.path, text: wrote.text }
      : nearest === null
        ? null
        : { path: nearest.path, text: read };
  const shownText = shown?.text ?? null;
  const steps = useMemo(() => (shownText === null ? [] : parseLifecycle(shownText)), [shownText]);
  const unknown = useNoInbox(
    host,
    nearest === null || host === undefined || candidates === null || nearest.path !== candidates[0] ? null : nearest.path,
    shownText,
  );
  if (host === undefined || candidates === null || nearest === null || shown === null) return null;
  const own = candidates[0]!;
  // Read from a folder above: the project has no copy of its own yet, so nothing has started.
  const from = shown.path === own ? null : shown.path;
  const by = host.me[0] ?? "";
  const remember = (text: string) => setWrote({ path: own, text, fromPath: nearest.path, from: read });
  /** One change to the project's own copy, read fresh and saved against what was read. */
  const change = async (edit: (text: string) => string | null, failed: string, moved: string) => {
    setProblem(null);
    try {
      const now = await host.io.read(own);
      const next = edit(now.text);
      if (next === null) {
        setProblem(moved);
        return false;
      }
      await host.io.write(own, next, now.etag);
      remember(next);
      return true;
    } catch (error) {
      setProblem(`${failed}: ${errorWords(error, "the file did not save")}`);
      return false;
    }
  };
  const start = async () => {
    setProblem(null);
    if (from === null || shown.text === null) return;
    const copy = startLifecycle(shown.text);
    if (copy === null) {
      setProblem(`${from} holds no steps to start from.`);
      return;
    }
    try {
      // Only where there is none: a copy made meanwhile (by the gateway or another person) is kept, never written over.
      const there = await host.io.read(own).then(
        (note) => note.text.trim() !== "",
        () => false,
      );
      if (there) {
        setProblem("This project has its own lifecycle now. Open it again to see it.");
        return;
      }
      await host.io.write(own, copy);
      remember(copy);
    } catch (error) {
      setProblem(`Couldn't start the lifecycle: ${errorWords(error, "the file did not save")}`);
    }
  };
  const moved = "The step has moved on. Open the project again to see where it is.";
  return (
    <LifecycleStatus
      steps={steps}
      status={status}
      me={host.me}
      problem={problem}
      phone={phone}
      from={from}
      noInbox={unknown}
      onOpen={onOpen}
      onEdit={() => onEdit(shown.path)}
      onHistory={from === null && steps[0]?.depends_on !== undefined ? () => onEdit(own.replace(/lifecycle\.csv$/, "activity.csv")) : undefined}
      onApprove={(step, approver) =>
        void change((text) => approveStep(text, step.id, approver, lifecycleAt(new Date())), "Couldn't approve", "Already approved, or the step has moved on.")
      }
      {...(by === ""
        ? {}
        : {
            onStart: () => void start(),
            onSkip: (step: LifecycleStep, reason: string) =>
              change((text) => skipStep(text, step.id, by, reason, lifecycleAt(new Date())), "Couldn't skip", moved),
            onBlock: (step: LifecycleStep, reason: string) => change((text) => blockStep(text, step.id, reason), "Couldn't mark it blocked", moved),
            onUnblock: (step: LifecycleStep) => void change((text) => unblockStep(text, step.id), "Couldn't unblock", moved),
          })}
    />
  );
}

/**
 * The gateway's names with no inbox for the project's own sheet, asked again when its text changes (a save may name
 * someone new). Empty until answered, for a sheet read from a folder above (nothing has started), and where it can't
 * be asked: the warning is extra, so the section never waits for it.
 */
function useNoInbox(host: ProjectLifecycleHost | undefined, path: string | null, text: string | null): readonly NoInbox[] {
  const [found, setFound] = useState<{ path: string; unknown: readonly NoInbox[] } | null>(null);
  const ask = host?.noInbox;
  useEffect(() => {
    if (ask === undefined || path === null) return;
    let live = true;
    void ask(path)
      .catch(() => null)
      .then((unknown) => {
        // A failed ask keeps what the last one said for this sheet.
        if (live && unknown !== null) setFound({ path, unknown });
      });
    return () => {
      live = false;
    };
  }, [ask, path, text]);
  return found === null || found.path !== path ? [] : found.unknown;
}

/** The approver name, as the step spells it, that the viewer answers to; null when they are not one still waiting. */
export function myApproval(step: LifecycleStep, me: readonly string[]): string | null {
  return waitingOn(step).find((who) => me.some((mine) => sameName(mine, who))) ?? null;
}

/** The note or sheet a step's `link` names ("projects/x/about.md (Steve approved)"), else null. */
export function linkedFile(link: string): string | null {
  const found = /(?:^|\s)([^\s()]+\.(?:md|csv))(?=$|[\s),;])/i.exec(link);
  return found === null ? null : found[1]!;
}

/** A step's actions in its details (the Dec 7 mock): Skip and Blocked ask why first; a blocked step has Unblock. */
export interface StepActions {
  /** Resolves true once saved, so the reason box can close. */
  readonly onSkip: (step: LifecycleStep, reason: string) => Promise<boolean>;
  readonly onBlock: (step: LifecycleStep, reason: string) => Promise<boolean>;
  readonly onUnblock: (step: LifecycleStep) => void;
}

export function LifecycleStatus({
  steps: listed,
  status = "",
  me = [],
  problem = null,
  phone = false,
  from = null,
  noInbox = [],
  onOpen,
  onEdit,
  onHistory,
  onApprove,
  onStart,
  onSkip,
  onBlock,
  onUnblock,
  now,
}: {
  steps: readonly LifecycleStep[];
  status?: string;
  me?: readonly string[];
  problem?: string | null;
  phone?: boolean;
  /**
   * The folder's lifecycle.csv the steps were read from, when the project has none of its own (SUPA-191 fix 2): the
   * section says it has not started and offers Start lifecycle, which writes the project's own copy.
   */
  from?: string | null;
  /** Names the open steps wait on that reach no inbox (SUPA-201): a warning line each, under the track. */
  noInbox?: readonly NoInbox[];
  onOpen: (path: string) => void;
  onEdit?: () => void;
  onHistory?: (() => void) | undefined;
  onApprove?: (step: LifecycleStep, approver: string) => void;
  onStart?: () => void;
  onSkip?: StepActions["onSkip"];
  onBlock?: StepActions["onBlock"];
  onUnblock?: StepActions["onUnblock"];
  /** The time due dates are read against; now, by default (a test pins it). */
  now?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const clock = now ?? Date.now();
  const [opened, setOpened] = useState<string | null | undefined>(undefined);
  if (listed.length === 0) return null;
  const notStarted = from !== null;
  // Not started: the folder's steps as they would begin, every one still to come, none open.
  const steps = notStarted ? listed.map((step) => ({ ...step, state: "waiting" as const, by: "", at: "", approved: [], note: "" })) : listed;
  const actions: StepActions | null = notStarted || onSkip === undefined || onBlock === undefined || onUnblock === undefined ? null : { onSkip, onBlock, onUnblock };
  const paused = projectPause(status);
  const current = notStarted || paused !== null ? [] : currentSteps(steps);
  const open = new Set(current.map((step) => step.id));
  const { done, total } = stepsDone(steps);
  const blocker = paused !== null ? ({ kind: "waiting", words: `Project ${paused}` } as const) : notStarted ? ({ kind: "waiting", words: `Not started · steps from ${from}` } as const) : blockingLine(steps);
  const head = current[0];
  const file = head === undefined ? null : linkedFile(head.link);
  const approval = onApprove === undefined ? undefined : current.flatMap((step) => {
    const name = myApproval(step, me);
    return name === null ? [] : [{ step, name }];
  })[0];
  const unreached = notStarted || paused !== null ? [] : noInboxLines(steps, noInbox);
  return (
    <View style={styles.section} testID="task-panel-lifecycle">
      <View style={styles.headRow}>
        <View style={styles.headWords}>
          <Text variant="meta" style={styles.stepsLabel}>
            Steps
          </Text>
          <Text variant="meta" style={styles.later}>{`${done} of ${total} done`}</Text>
        </View>
        {onHistory && <TextLink label="History" onPress={onHistory} testID="lifecycle-history" />}
        {onEdit === undefined ? null : <TextLink label="Edit lifecycle" onPress={onEdit} testID="lifecycle-edit" />}
      </View>
      {/* The step track (call 1, picked 2026-12-08): every step in a row, done ones crossed out, the open one with its mark. */}
      <View style={styles.blocker} testID={blocker === null ? "lifecycle-blocker" : `lifecycle-blocker-${blocker.kind}`} accessibilityLabel={blocker === null ? "Every step is closed" : blocker.words}>
        {paused !== null ? (
          <StatusWords tone="waiting" variant="meta">{`Project ${paused}`}</StatusWords>
        ) : notStarted ? (
          <Text variant="meta" style={styles.later} testID="lifecycle-not-started">
            {`Not started · steps from ${from}`}
          </Text>
        ) : null}
        {/* The track and Open on one line, Approve under them, at every width (A-P19, Steve Jobs, 2026-12-07). */}
        <View style={styles.blockerLine} testID="lifecycle-blocker-line">
          <StepTrack steps={steps} open={open} variant="rowTitle" />
          {file === null ? null : (
            <View style={styles.openLink}>
              <TextLink label={head?.id === "brief" ? "Open brief ↗" : "Open ↗"} onPress={() => onOpen(file)} testID="lifecycle-open" />
            </View>
          )}
        </View>
        {/* A step nobody receives (SUPA-201): plain words with the waiting mark, no chip. */}
        {/* Set apart from the track by a step of space, so it doesn't read as one more step (Mock Verifier, 2026-12-09). */}
        {unreached.length === 0 ? null : (
          <View style={styles.noInbox} testID="lifecycle-no-inbox-lines">
            {unreached.map((words, at) => (
              <View key={words} style={styles.blockerAct}>
                <StatusWords tone="waiting" variant="meta" testID={at === 0 ? "lifecycle-no-inbox" : `lifecycle-no-inbox-${at}`}>
                  {words}
                </StatusWords>
              </View>
            ))}
          </View>
        )}
        {approval === undefined ? null : (
          <View style={styles.blockerAct} testID="lifecycle-approve-row">
            <Button label="Approve" kind="quiet" size="sm" onPress={() => onApprove?.(approval.step, approval.name)} accessibilityLabel={`Approve ${approval.step.step}`} testID="lifecycle-approve" />
          </View>
        )}
        {!notStarted || paused !== null || onStart === undefined ? null : (
          <View style={styles.blockerAct} testID="lifecycle-start-row">
            <Button
              label="Start lifecycle"
              kind="quiet"
              size="sm"
              onPress={onStart}
              accessibilityLabel="Start lifecycle: copy these steps into this project"
              testID="lifecycle-start"
            />
          </View>
        )}
      </View>
      {problem === null ? null : (
        <Text variant="meta" style={styles.problem} testID="lifecycle-problem">
          {problem}
        </Text>
      )}
      {steps.map((step, at) => {
        const sideBySide = step.type === "verification" && (steps[at - 1]?.type === "verification" || steps[at + 1]?.type === "verification");
        // The open step shows its details until another is chosen.
        const expanded = opened === undefined ? !notStarted && step.id === head?.id : opened === step.id;
        return (
          <StepLine
            key={step.id}
            step={step}
            current={open.has(step.id)}
            sideBySide={sideBySide}
            expanded={expanded}
            onToggle={() => setOpened(expanded ? null : step.id)}
            onOpen={onOpen}
            phone={phone}
            now={clock}
            paused={paused !== null}
            actions={open.has(step.id) || (step.depends_on !== undefined && step.state === "blocked" && !paused) ? actions : null}
          />
        );
      })}
    </View>
  );
}

function StepLine({
  step,
  current,
  sideBySide,
  expanded,
  onToggle,
  onOpen,
  phone,
  now,
  paused,
  actions,
}: {
  step: LifecycleStep;
  current: boolean;
  sideBySide: boolean;
  expanded: boolean;
  onToggle: () => void;
  onOpen: (path: string) => void;
  phone: boolean;
  now: number;
  paused: boolean;
  /** The open step's Skip, Blocked and Unblock, for a reader who may change the file; else null. */
  actions: StepActions | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const closed = isClosedStep(step);
  const failed = step.state === "failed";
  const later = !closed && !current;
  const graph = step.depends_on !== undefined;
  const who = graph ? assigneeName(step.owner) : step.state === "done" ? step.by : current ? whoHasIt(step) : "";
  const due = paused ? null : dueWords(step, now);
  return (
    <View style={styles.step} testID={`lifecycle-step-${step.id}`}>
      <Pressable onPress={onToggle} role="button" accessibilityLabel={failed ? `${step.step}, failed` : undefined} accessibilityState={{ expanded }} aria-expanded={expanded} style={[styles.line, phone && styles.lineTap]}>
        {step.state === "blocked" || failed ? (
          <StatusWords tone="blocked" numberOfLines={failed ? 2 : 1} style={styles.blockedName} testID={`lifecycle-step-${step.id}-${step.state}`}>
            {failed ? `${step.step} failed` : step.blocked_by ? `${step.step} · ${step.blocked_by}` : step.step}
          </StatusWords>
        ) : null}
        {failed ? null : (
          <Text
            variant="meta"
            numberOfLines={1}
            accessibilityLabel={`${step.step}, ${STATE_WORD[step.state === "waiting" && current && !graph ? "active" : step.state]}`}
            style={[styles.words, current && styles.open, later && styles.later, step.state === "skipped" && styles.later, step.state === "done" && styles.done]}
          >
            {step.state === "blocked" ? "" : step.step}
            {who === "" ? null : <Text variant="meta" style={styles.who}>{` · ${who}`}</Text>}
          </Text>
        )}
        {sideBySide && !closed && !phone ? (
          <Text variant="meta" style={styles.when} testID="lifecycle-side-by-side">
            side by side
          </Text>
        ) : null}
        {due === null ? null : due.overdue ? (
          <StatusWords tone="waiting" style={styles.overdueBox} textStyle={styles.overdue} testID={`lifecycle-step-${step.id}-overdue`}>
            overdue
          </StatusWords>
        ) : (
          <Text variant="meta" style={styles.when} testID={`lifecycle-step-${step.id}-due`}>
            {due.words}
          </Text>
        )}
        {step.state === "done" && step.at !== "" ? (
          <Text variant="meta" style={styles.when}>
            {shortAt(step.at)}
          </Text>
        ) : null}
        {step.state === "skipped" || step.state === "parked" || step.state === "historical" || step.state === "cancelled" ? (
          <Text variant="meta" style={styles.when} testID={step.state === "parked" ? `lifecycle-step-${step.id}-parked` : undefined}>
            {step.state === "parked" ? "Parked" : step.state === "historical" ? "Historical exception" : step.state === "cancelled" ? "Cancelled" : "Skipped"}
          </Text>
        ) : null}
      </Pressable>
      {expanded ? (
        <View style={styles.details} testID={`lifecycle-details-${step.id}`}>
          {graph && <Detail label="Assignee" words={who} />}
          {graph && <Detail label="Depends on" words={step.depends_on ?? ""} />}
          <Detail label="Done when" words={step.doneWhen} />
          {paused || failed || externalHold(step) !== "" || step.state === "historical" || step.approvers.length === 0 ? null : <Detail label="Approvers" words={`${step.approvers.join(", ")} · getting them is ${step.owner === "" ? "the owner" : step.owner}'s job`} />}
          {current ? <Detail label="Waiting on" words={externalHold(step)} /> : null}
          <Detail label="FYI" words={step.fyi?.join(", ") ?? ""} />
          <Detail label="Self-review" words={step.selfReview?.join(", ") ?? ""} />
          {failed ? (
            <>
              <Detail label="Back with" words={graph ? "Builder" : repairOwner(step) || "No builder assigned"} />
              <Detail label="Failure" words={reasonOf(step)} />
            </>
          ) : null}
          {step.state === "historical" ? <Detail label="Reason" words={step.note} /> : null}
          <Detail label="Template" words={step.template} file={linkedFile(step.template)} onOpen={onOpen} />
          <Detail label={graph ? "Instructions" : "Prompt for agents"} words={step.prompt} />
          {(!graph && step.state === "skipped") || step.state === "blocked" || step.state === "parked" ? (
            <Detail label={step.state === "skipped" ? "Why skipped" : step.state === "parked" ? "Why parked" : "Blocked by"} words={graph ? step.note : reasonOf(step)} />
          ) : null}
          {graph ? (
            <Detail label="Evidence" words={step.link} file={linkedFile(step.link)} onOpen={onOpen} />
          ) : (step.state === "skipped" || step.state === "blocked" || step.state === "parked") && step.note === "" ? null : (
            <Detail label={step.id === "brief" ? "Brief" : "Link"} words={step.link} file={linkedFile(step.link)} onOpen={onOpen} />
          )}
          {actions === null || failed || step.state === "parked" ? null : <StepActionsRow step={step} actions={actions} phone={phone} />}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The open step's actions (the Dec 7 mock in projects/project-lifecycle): Skip and Blocked, quiet, each asking for
 * its reason in a field before it saves (Enter saves; a skip needs one); a blocked step has Unblock instead.
 */
function StepActionsRow({ step, actions, phone }: { step: LifecycleStep; actions: StepActions; phone: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const [asking, setAsking] = useState<"skip" | "block" | null>(null);
  const [words, setWords] = useState("");
  const [saving, setSaving] = useState(false);
  const size = phone ? "lg" : "sm";
  if (step.state === "blocked") {
    return (
      <View style={styles.acts} testID={`lifecycle-actions-${step.id}`}>
        <Button
          label="Unblock"
          kind="quiet"
          size={size}
          onPress={() => actions.onUnblock(step)}
          accessibilityLabel={`Unblock ${step.step}`}
          testID="lifecycle-unblock"
        />
      </View>
    );
  }
  if (asking !== null) {
    const save = async () => {
      if (words.trim() === "" || saving) return;
      setSaving(true);
      const saved = await (asking === "skip" ? actions.onSkip(step, words) : actions.onBlock(step, words));
      setSaving(false);
      if (saved) {
        setAsking(null);
        setWords("");
      }
    };
    return (
      <View style={styles.ask} testID={`lifecycle-ask-${asking}`}>
        <TextField
          label={asking === "skip" ? "Why skip it?" : "What blocks it?"}
          labelHidden
          size={phone ? "lg" : "sm"}
          placeholder={asking === "skip" ? "Why skip it? (required)" : "What blocks it?"}
          value={words}
          onChangeText={setWords}
          onSubmitEditing={() => void save()}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === "Escape") setAsking(null);
          }}
          returnKeyType="done"
          autoFocus
          editable={!saving}
          containerStyle={styles.askField}
          testID="lifecycle-reason"
        />
        <Text variant="meta" style={styles.later}>
          Enter to save
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.acts} testID={`lifecycle-actions-${step.id}`}>
      <Button label="Skip" kind="quiet" size={size} onPress={() => setAsking("skip")} accessibilityLabel={`Skip ${step.step}`} testID="lifecycle-skip" />
      <Button
        label="Blocked"
        kind="quiet"
        size={size}
        onPress={() => setAsking("block")}
        accessibilityLabel={`Mark ${step.step} blocked`}
        testID="lifecycle-block"
      />
    </View>
  );
}

/** One line of a step's details; a file it names is a link that opens it in a new tab. */
function Detail({ label, words, file = null, onOpen }: { label: string; words: string; file?: string | null; onOpen?: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  if (words === "") return null;
  return (
    <Text variant="meta" style={styles.detail}>
      <Text variant="meta" style={styles.later}>{`${label} `}</Text>
      {file === null || onOpen === undefined ? words : <TextLink label={`${words} ↗`} onPress={() => onOpen(file)} />}
    </Text>
  );
}

function assigneeName(value: string): string {
  if (value === "builder") return "Builder";
  const match = /^(subagent|position):(.+)$/.exec(value);
  if (!match) return value;
  const role = match[2]!.replace(/-/g, " ").replace(/^(cto|sre|qa|ux)$/i, word => word.toUpperCase());
  return match[1] === "subagent" ? role + " subagent" : role;
}

/** Who has the open step: its approvers with a tick on those who said yes, else its owner. */
function whoHasIt(step: LifecycleStep): string {
  if (externalHold(step) !== "") return externalHold(step);
  if (step.approvers.length === 0 || step.state === "blocked" || step.state === "parked") return step.owner;
  const yes = step.approved;
  return step.approvers.map((who) => (yes.includes(who) ? `${who} ✓` : who)).join(", ");
}

/** The state a screen reader hears after a step's name, now that no mark draws it. */
const STATE_WORD: Record<LifecycleStep["state"], string> = { pending: "pending", ready: "ready", cancelled: "cancelled", waiting: "not yet", active: "open", done: "done", skipped: "skipped", blocked: "blocked", parked: "parked", failed: "failed", historical: "historical exception" };

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 0 },
    headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2, paddingBottom: space.x1 },
    headWords: { flexDirection: "row", alignItems: "baseline", gap: space.x2, flexShrink: 1 },
    stepsLabel: { fontWeight: "600", color: colors.chromeMuted },
    problem: { color: colors.critText, paddingBottom: space.x1 },
    step: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    details: { gap: space.x1, paddingBottom: space.x2 },
    detail: { color: colors.text2 },
    // The top line is plain words with their pencil mark: no tinted box (no status pills, Sayo, 2026-12-08).
    blocker: { flexDirection: "column", alignItems: "stretch", gap: space.x1, paddingVertical: space.x1, marginBottom: space.x1 },
    blockerLine: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    blockerAct: { flexDirection: "row" },
    noInbox: { paddingTop: space.x2, gap: space.x1 },
    // The words take the line, and Open keeps its place at the line's end.
    // Open keeps its words whole at the line's end.
    openLink: { flexShrink: 0, marginLeft: "auto" },
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26 },
    lineTap: { minHeight: 44 },
    words: { flex: 1, minWidth: 0, color: colors.text },
    open: { fontWeight: "600" },
    // Muted words only: the step track above already crosses done steps out (Mock Verifier, #528).
    done: { color: colors.chromeMuted },
    blockedName: { alignSelf: "center", flexShrink: 1, minWidth: 0 },
    overdue: { color: colors.warnText },
    overdueBox: { alignSelf: "center" },
    who: { color: colors.text2 },
    later: { color: colors.chromeMuted },
    when: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    acts: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, paddingTop: space.x1 },
    ask: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingTop: space.x1 },
    askField: { flex: 1, minWidth: 0 },
  });
