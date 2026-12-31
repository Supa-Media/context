/** The two facts the table (`WorkTable`) and the phone's row (`WorkCard`) draw the same. */

import { StyleSheet } from "react-native";
import { pointerType, ProgressRing, Text, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { WorkFacts } from "./logic/workFacts";

/** A cell's words; `line` cuts them to one line. */
export function Words({ line = false, children }: { line?: boolean; children: string }) {
  const text = useThemedStyles(makeText);
  return (
    <Text numberOfLines={line ? 1 : undefined} style={text.cell}>
      {children}
    </Text>
  );
}

export function Verified({ facts: { measured, percent, path } }: { facts: WorkFacts }) {
  if (measured === null || percent === null) return <Words>—</Words>;
  const { part, total } = measured;
  return (
    <ProgressRing
      seed={path}
      fraction={part / total}
      label={percent}
      detail={`${part} of ${total} estimated minutes verified · ${total - part} min remaining`}
      testID="project-verified-ring"
    />
  );
}

const makeText = (colors: Colors) =>
  StyleSheet.create({
    cell: { minWidth: 0, maxWidth: "100%", fontSize: pointerType.ui, color: colors.text2, flexShrink: 1 },
  });
