/**
 * A project's open lifecycle step, said on its row right after the name (the project-lifecycle brief, "Row: the current
 * step's name next to the status mark"; row option A, "after the name"), drawn to the UI/UX guide: plain words, never a
 * pill. A step waiting on someone gets the amber pencil underline, a blocked one the red highlighter; work that is moving
 * stays quiet grey, so only what needs action stands out on a long list.
 *
 * Read from the project's own lifecycle.csv, through the page's own source and cache (`useNearestLifecycle`), the file
 * its panel reads. A project with no copy of its own has not started, and its row says nothing.
 */

import { StyleSheet } from "react-native";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useMemo } from "react";
import type { FolderListSource } from "../../listBlock/model";
import { lifecycleCandidates, parseLifecycle, rowStep } from "./lifecycle";
import { useNearestLifecycle } from "./useNearestLifecycle";

/** The words for a project's row, from its own lifecycle.csv's text; null when there is nothing to say. */
export function rowStepOf(text: string | null): ReturnType<typeof rowStep> {
  if (text === null) return null;
  return rowStep(parseLifecycle(text));
}

export function RowStep({ source, project, kind }: { source: FolderListSource; project: string; kind: "folder" | "note" }) {
  const styles = useThemedStyles(makeStyles);
  const candidates = useMemo(() => lifecycleCandidates(project, kind), [project, kind]);
  const nearest = useNearestLifecycle(source, candidates);
  // Only the project's own copy: a folder's steps above it mean it has not started.
  const own = nearest !== null && nearest.path === candidates[0] && nearest.body.kind === "text" ? nearest.body.text : null;
  const step = useMemo(() => rowStepOf(own), [own]);
  if (step === null) return null;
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

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    quiet: { color: colors.chromeMuted, flexShrink: 0, maxWidth: "60%" },
    marked: { alignSelf: "center", flexShrink: 0, maxWidth: "60%" },
  });
