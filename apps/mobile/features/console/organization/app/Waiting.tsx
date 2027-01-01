import { StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { UndoLine } from "../../../design/components/UndoLine";
import { space } from "../../../design/tokens";
import { useOrg } from "./orgUi";
import { counted } from "./readingWords";
import type { Publishing } from "./usePublish";

/** What the bar over the chart is told, on a computer and on a phone. */
export interface OrgBarProps {
  readonly publishing: Publishing;
  readonly onPublish: () => void;
  readonly onDrop: () => void;
  readonly areasFailed: boolean;
}

/** The narrowest phone with room for a count beside the team's name and what else stands in its row (pt). */
export const COUNT_FITS = 360;

/** The changes that wait: how many, Undo, and Publish, the one solid button of the page. Not `said`, how many is only in Undo's name. */
export function Waiting({ publishing, onPublish, said = true }: Pick<OrgBarProps, "publishing" | "onPublish"> & { said?: boolean }) {
  const ui = useOrg();
  const changes = counted(ui.edits.length, "change");
  return (
    <View style={styles.ends}>
      {publishing.left === null ? <UndoLine message={ui.compact || ui.open !== null ? changes : `${changes} not published`} onUndo={publishing.busy ? undefined : ui.undo} touch={ui.compact} bare={!said} testID="org-waiting" undoTestID="org-undo" /> : null}
      <Button kind="primary" label={publishing.busy ? "Publishing…" : "Publish"} disabled={publishing.busy} onPress={onPublish} style={styles.publish} testID="org-publish" />
    </View>
  );
}

/** Why the last publish did not finish, and a way to drop what is left of it. */
export function PublishFailed({ publishing, onDrop }: Pick<OrgBarProps, "publishing" | "onDrop">) {
  const { compact } = useOrg();
  return publishing.said === null ? null : (
    <UndoLine message={publishing.said} tone="crit" icon="bang" onUndo={onDrop} undoLabel="Drop the rest" whole touch={compact} style={[styles.said, compact && styles.saidTouch]} testID="org-publish-failed" />
  );
}

const styles = StyleSheet.create({
  ends: { flexDirection: "row", alignItems: "center", gap: space.x4, flexShrink: 0 },
  // A button stands at the top of a row unless told otherwise.
  publish: { alignSelf: "center" },
  said: { paddingHorizontal: space.x5, paddingBottom: space.x3 },
  saidTouch: { paddingHorizontal: space.x4 },
});
