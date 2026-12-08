/**
 * A project's Status section in the side panel (Seyi, 2026-12-07; doc projects/project-lifecycle/about.md
 * in @supa), on for everyone: one line that says what holds the project up, with
 * Approve on it for a waiting approver and the open step's file to open in a new tab, then every step of
 * its `lifecycle.csv` as a line in the panel's own grammar (26pt over a hairline, `meta` words, a 13pt
 * mark): done steps say who and when, the open step says who has it, later steps are dimmed. A step opens
 * to its done-when, approvers, template and prompt. "Edit lifecycle" opens the file in the CSV editor:
 * there is no settings screen of its own (Seyi, 2026-12-07).
 */

import { Pressable, StyleSheet, View } from "react-native";
import { Circle, Svg } from "react-native-svg";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Pill } from "../../../../design/components/Pill";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useMemo, useState } from "react";
import type { MailNoteIO } from "../../../mailPage/MailThread";
import type { FolderListSource } from "../../listBlock/model";
import { usePanelBody } from "../panel/usePanelBody";
import { StatusTop, statusLineOption } from "./statusLineOptions";
import { approveStep, blockingLine, currentSteps, lifecycleAt, lifecyclePathOf, parseLifecycle, sameName, stepsDone, waitingOn, type LifecycleStep } from "./lifecycle";

/** What the panel is handed to draw and approve a project's lifecycle (`FolderPageHost.lifecycle`). */
export interface ProjectLifecycleHost {
  readonly io: Pick<MailNoteIO, "read" | "write">;
  /** The viewer's names and handles, to match the `approvers` column; empty for a reader who may not approve. */
  readonly me: readonly string[];
}

const MARK = 13;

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
  onOpen,
  onEdit,
  phone = false,
}: {
  host: ProjectLifecycleHost | undefined;
  source: FolderListSource | undefined;
  project: string;
  kind: "folder" | "note";
  /** Opens a step's file in a new tab. */
  onOpen: (path: string) => void;
  /** Opens the lifecycle.csv itself, in the CSV editor. */
  onEdit: (path: string) => void;
  /** A phone: each step's line is a 44pt target. */
  phone?: boolean;
}) {
  const path = host === undefined ? null : lifecyclePathOf(project, kind);
  const body = usePanelBody(source, path);
  // What this panel last wrote, shown until the page's own read catches up with it.
  const [wrote, setWrote] = useState<{ path: string; from: string | null; text: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const read = body.kind === "text" ? body.text : null;
  const text = wrote !== null && wrote.path === path && wrote.from === read ? wrote.text : read;
  const steps = useMemo(() => (text === null ? [] : parseLifecycle(text)), [text]);
  if (host === undefined || path === null) return null;
  const approve = async (step: LifecycleStep, approver: string) => {
    setProblem(null);
    try {
      const now = await host.io.read(path);
      const next = approveStep(now.text, step.id, approver, lifecycleAt(new Date()));
      if (next === null) {
        setProblem("Already approved, or the step has moved on.");
        return;
      }
      await host.io.write(path, next, now.etag);
      setWrote({ path, from: read, text: next });
    } catch (error) {
      setProblem(`Couldn't approve: ${error instanceof Error ? error.message : "the file did not save"}`);
    }
  };
  return (
    <LifecycleStatus
      steps={steps}
      me={host.me}
      problem={problem}
      phone={phone}
      onOpen={onOpen}
      onEdit={() => onEdit(path)}
      onApprove={(step, approver) => void approve(step, approver)}
    />
  );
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

export function LifecycleStatus({
  steps,
  me = [],
  problem = null,
  phone = false,
  onOpen,
  onEdit,
  onApprove,
}: {
  steps: readonly LifecycleStep[];
  me?: readonly string[];
  problem?: string | null;
  phone?: boolean;
  onOpen: (path: string) => void;
  onEdit?: () => void;
  onApprove?: (step: LifecycleStep, approver: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [opened, setOpened] = useState<string | null | undefined>(undefined);
  if (steps.length === 0) return null;
  const current = currentSteps(steps);
  const open = new Set(current.map((step) => step.id));
  const { done, total } = stepsDone(steps);
  const blocker = blockingLine(steps);
  const head = current[0];
  const file = head === undefined ? null : linkedFile(head.link);
  const mine = head === undefined || onApprove === undefined || head.state === "blocked" ? null : myApproval(head, me);
  return (
    <View style={styles.section} testID="task-panel-lifecycle">
      <View style={styles.headRow}>
        <Text variant="eyebrow" style={styles.head}>{`Status · ${done} of ${total} steps`}</Text>
        {onEdit === undefined ? null : <TextLink label="Edit lifecycle" onPress={onEdit} testID="lifecycle-edit" />}
      </View>
      {statusLineOption() !== 0 ? (
        <StatusTop
          steps={steps}
          health={null}
          file={file}
          fileLabel={head?.id === "brief" ? "Open brief ↗" : "Open ↗"}
          canApprove={mine !== null && head !== undefined}
          onOpen={onOpen}
          onApprove={() => (head === undefined || mine === null ? undefined : onApprove?.(head, mine))}
        />
      ) : blocker === null ? (
        <View style={[styles.blocker, styles.blockerDone]} testID="lifecycle-blocker">
          <Icon name="check" size={11} color={colors.ok} />
          <Text variant="meta" style={styles.blockerWords}>
            Every step is done
          </Text>
        </View>
      ) : (
        <View style={[styles.blocker, styles.blockerStack, blocker.kind === "blocked" ? styles.blockerStop : blocker.kind === "moving" ? styles.blockerMoving : null]} testID={`lifecycle-blocker-${blocker.kind}`}>
          {/* The phone's layout at every width (A-P19, Steve Jobs, 2026-12-07): the words and Open on one line, Approve under them. */}
          <View style={styles.blockerLine}>
            {blocker.kind === "moving" ? (
              <View style={[styles.pip, { backgroundColor: colors.accent }]} />
            ) : (
              <Icon name="pause" size={10} color={blocker.kind === "blocked" ? colors.crit : colors.warn} />
            )}
            <Text variant="meta" style={styles.blockerWords}>
              {blocker.words}
            </Text>
            {file === null ? null : <TextLink label={head?.id === "brief" ? "Open brief ↗" : "Open ↗"} onPress={() => onOpen(file)} testID="lifecycle-open" />}
          </View>
          {mine === null || head === undefined ? null : (
            <View style={styles.blockerAct} testID="lifecycle-approve-row">
              <Button label="Approve" kind="primary" size="sm" onPress={() => onApprove?.(head, mine)} accessibilityLabel={`Approve ${head.step}`} testID="lifecycle-approve" />
            </View>
          )}
        </View>
      )}
      {problem === null ? null : (
        <Text variant="meta" style={styles.problem} testID="lifecycle-problem">
          {problem}
        </Text>
      )}
      {steps.map((step, at) => {
        const sideBySide = step.type === "verification" && (steps[at - 1]?.type === "verification" || steps[at + 1]?.type === "verification");
        // The open step shows its details until another is chosen.
        const expanded = opened === undefined ? step.id === head?.id : opened === step.id;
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
            colors={colors}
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
  colors,
}: {
  step: LifecycleStep;
  current: boolean;
  sideBySide: boolean;
  expanded: boolean;
  onToggle: () => void;
  onOpen: (path: string) => void;
  phone: boolean;
  colors: Colors;
}) {
  const styles = useThemedStyles(makeStyles);
  const closed = step.state === "done" || step.state === "skipped";
  const later = !closed && !current;
  const who = step.state === "done" ? step.by : current ? whoHasIt(step) : "";
  return (
    <View style={styles.step} testID={`lifecycle-step-${step.id}`}>
      <Pressable onPress={onToggle} role="button" accessibilityState={{ expanded }} style={[styles.line, phone && styles.lineTap]}>
        <StepMark step={step} current={current} colors={colors} />
        <Text variant="meta" numberOfLines={1} style={[styles.words, later && styles.later, step.state === "skipped" && styles.later]}>
          {step.step}
          {who === "" ? null : <Text variant="meta" style={styles.who}>{` · ${who}`}</Text>}
        </Text>
        {sideBySide && !closed ? (
          <View style={styles.pill}>
            <Pill flat={statusLineOption() === 0} testID="lifecycle-side-by-side">
              side by side
            </Pill>
          </View>
        ) : null}
        {step.state === "done" && step.at !== "" ? (
          <Text variant="meta" style={styles.when}>
            {shortAt(step.at)}
          </Text>
        ) : null}
        {step.state === "skipped" ? (
          <Text variant="meta" style={styles.when}>
            skipped
          </Text>
        ) : null}
      </Pressable>
      {expanded ? (
        <View style={styles.details} testID={`lifecycle-details-${step.id}`}>
          <Detail label="Done when" words={step.doneWhen} />
          {step.approvers.length === 0 ? null : <Detail label="Approvers" words={`${step.approvers.join(", ")} · getting them is ${step.owner === "" ? "the owner" : step.owner}'s job`} />}
          <Detail label="Template" words={step.template} file={linkedFile(step.template)} onOpen={onOpen} />
          <Detail label="Prompt for agents" words={step.prompt} />
          <Detail
            label={step.state === "skipped" ? "Why skipped" : step.state === "blocked" ? "Blocked by" : step.id === "brief" ? "Brief" : "Link"}
            words={step.link}
            file={step.state === "skipped" || step.state === "blocked" ? null : linkedFile(step.link)}
            onOpen={onOpen}
          />
        </View>
      ) : null}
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

/** Who has the open step: its approvers with a tick on those who said yes, else its owner. */
function whoHasIt(step: LifecycleStep): string {
  if (step.approvers.length === 0) return step.owner;
  const yes = step.approved;
  return step.approvers.map((who) => (yes.includes(who) ? `${who} ✓` : who)).join(", ");
}

/** Done: a filled check. Open: the accent ring with its centre. Blocked: the pause mark. Later: a dotted ring. */
function StepMark({ step, current, colors }: { step: LifecycleStep; current: boolean; colors: Colors }) {
  const styles = useThemedStyles(makeStyles);
  if (step.state === "done") {
    return (
      <View style={[styles.mark, { borderColor: colors.ok, backgroundColor: colors.ok }]} accessibilityLabel="Done">
        <Icon name="check" size={9} color={colors.ground} />
      </View>
    );
  }
  if (step.state === "blocked") {
    return (
      <View style={[styles.mark, { borderColor: colors.crit }]} accessibilityLabel="Blocked">
        <Icon name="pause" size={7} color={colors.crit} />
      </View>
    );
  }
  if (step.state === "skipped") {
    return (
      <View style={[styles.mark, { borderColor: colors.lineStrong }]} accessibilityLabel="Skipped">
        <View style={[styles.dash, { backgroundColor: colors.chromeMuted }]} />
      </View>
    );
  }
  if (current) {
    return (
      <View style={styles.box} accessibilityLabel="Open">
        <Svg width={MARK} height={MARK} viewBox={`0 0 ${MARK} ${MARK}`}>
          <Circle cx={MARK / 2} cy={MARK / 2} r={(MARK - 1.5) / 2} stroke={colors.accent} strokeWidth={1.5} fill="none" />
          <Circle cx={MARK / 2} cy={MARK / 2} r={2.5} fill={colors.accent} />
        </Svg>
      </View>
    );
  }
  return (
    <View style={styles.box} accessibilityLabel="Not yet">
      <Svg width={MARK} height={MARK} viewBox={`0 0 ${MARK} ${MARK}`}>
        <Circle cx={MARK / 2} cy={MARK / 2} r={(MARK - 1) / 2} stroke={colors.lineStrong} strokeWidth={1} strokeDasharray="1.5 2" fill="none" />
      </Svg>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 0 },
    headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x2, paddingBottom: space.x1 },
    head: { flexShrink: 1 },
    problem: { color: colors.critText, paddingBottom: space.x1 },
    step: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    details: { gap: space.x1, paddingLeft: 21, paddingBottom: space.x2 },
    detail: { color: colors.text2 },
    blocker: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingHorizontal: space.x2,
      paddingVertical: space.x1,
      marginBottom: space.x1,
      borderRadius: radii.sm,
      flexWrap: "wrap",
      rowGap: space.x1,
      backgroundColor: colors.warnWash,
    },
    blockerStop: { backgroundColor: colors.critWash },
    blockerDone: { backgroundColor: colors.okWash },
    blockerMoving: { backgroundColor: colors.accentDim },
    pip: { width: 7, height: 7, borderRadius: radii.pill },
    // The waiting box stacks: its line (mark, words, Open), then Approve under it, at every width.
    blockerStack: { flexDirection: "column", alignItems: "stretch", flexWrap: "nowrap" },
    blockerLine: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    blockerAct: { flexDirection: "row" },
    // The words take the line, and Open keeps its place at the line's end.
    blockerWords: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, color: colors.text },
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26 },
    lineTap: { minHeight: 44 },
    pill: { alignSelf: "center" },
    words: { flex: 1, minWidth: 0, color: colors.text },
    who: { color: colors.text2 },
    later: { color: colors.chromeMuted },
    when: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
    box: { width: MARK, height: MARK, flexShrink: 0 },
    mark: { width: MARK, height: MARK, borderRadius: radii.pill, borderWidth: 1.5, alignItems: "center", justifyContent: "center", flexShrink: 0 },
    dash: { width: 5, height: 1.5 },
  });
