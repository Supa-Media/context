/**
 * A project's open lifecycle step, said on its row right after the name (the project-lifecycle brief, "Row: the current
 * step's name next to the status mark"; row option A, "after the name"), drawn to the UI/UX guide: plain words, never a
 * pill. A step waiting on someone gets the amber pencil underline, a blocked one the red highlighter; work that is moving
 * stays quiet grey, so only what needs action stands out on a long list. The words are the open step as the panel's
 * step track says it (call 1, the step track, picked 2026-12-08).
 *
 * Read from the project's own lifecycle.csv, through the page's own source and cache (`useNearestLifecycle`), the file
 * its panel reads. A project with no copy of its own has not started, and its row says nothing.
 */

import { StyleSheet } from "react-native";
import { StatusWords } from "../../../../design/components/StatusWords";
import { projectsLook } from "../projectsLook";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useMemo } from "react";
import type { FolderListSource } from "../../listBlock/model";
import { currentSteps, lifecycleCandidates, parseLifecycle, projectPause, trackLabel } from "./lifecycle";
import { useNearestLifecycle } from "./useNearestLifecycle";

/**
 * The words for a project's row, from its own lifecycle.csv's text: the open step as the panel's step track says it
 * ("Write the brief: waiting on Lin and Grace"), side-by-side steps joined with "+", and the strongest mark among
 * them. Null when there is nothing to say.
 */
export function rowStepOf(text: string | null, status = ""): { kind: "blocked" | "waiting" | "moving"; words: string } | null {
  const paused = projectPause(status);
  if (paused !== null) return { kind: "waiting", words: `Project ${paused}` };
  if (text === null) return null;
  const open = currentSteps(parseLifecycle(text));
  if (open.length === 0) return null;
  const labels = open.map(trackLabel);
  const kind = labels.some((label) => label.tone === "blocked") ? "blocked" : labels.some((label) => label.tone === "waiting") ? "waiting" : "moving";
  return { kind, words: labels.map((label) => label.words).join(" + ") };
}

export function RowStep({ source, project, kind, status = "" }: { source: FolderListSource; project: string; kind: "folder" | "note"; status?: string }) {
  const styles = useThemedStyles(makeStyles);
  const candidates = useMemo(() => lifecycleCandidates(project, kind), [project, kind]);
  const nearest = useNearestLifecycle(source, candidates, true);
  // Only the project's own copy: a folder's steps above it mean it has not started.
  const own = nearest !== null && nearest.path === candidates[0] && nearest.body.kind === "text" ? nearest.body.text : null;
  const step = useMemo(() => rowStepOf(own, status), [own, status]);
  if (step === null) return null;
  // With the redesign the row's status column says why with its pencil mark (`cardStatus`): the step is plain words, once.
  if (projectsLook.redesign) {
    return (
      <Text variant="meta" numberOfLines={1} style={styles.quiet} testID="projects-row-step">
        {currentSteps(parseLifecycle(own ?? "")).map((open) => open.step).join(" + ")}
      </Text>
    );
  }
  if (step.kind === "moving") {
    return (
      <Text variant="meta" numberOfLines={1} style={styles.quiet} testID="projects-row-step">
        {step.words}
      </Text>
    );
  }
  return (
    <StatusWords tone={step.kind} numberOfLines={1} style={styles.marked} testID={`projects-row-step-${step.kind}`}>
      {step.words}
    </StatusWords>
  );
}

/** How much faster than the name (1) the step's words give up their room. */
const STEP_YIELDS = 1000;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The words take what the name leaves, and no more; the name is never cut for them (Mock Verifier, #529). The name
    // can shrink too, for the status word between them, so these give way far faster. They once kept their full width
    // and ran under the health words (Seyi, 2026-12-23).
    quiet: { color: colors.chromeMuted, flexShrink: STEP_YIELDS, minWidth: 0 },
    marked: { alignSelf: "center", flexShrink: STEP_YIELDS, minWidth: 0 },
  });
