import { Button } from "../../../design/components/Button";
import { Dialog, DialogActions } from "../../../design/components/Dialog";
import { Text } from "../../../design/components/Text";
import { allInside, areaIn, type OrgArea } from "../model";
import { useOrg } from "../orgUi";
import { insideCounted } from "./menuActs";
import { insideSaid } from "./pickers";
import { useDialogEscape } from "./useDialogEscape";

/** Asked only where an area has something inside: whether that goes with it. Its folder and every note stay in the files either way. */
export function DeleteAreaDialog({ area, onClose }: { area: OrgArea; onClose: () => void }) {
  const ui = useOrg();
  const { model } = ui;
  const areas = allInside(model, area.id).length;
  const up = areaIn(model, area.parent);
  // Metrics need an area to be in: at the top level that is the workspace's own, where it has one.
  const lost = area.metrics.length > 0 && up === null && areaIn(model, model.root) === null;
  const to = insideSaid(model, area.parent);
  const shut = useDialogEscape(() => false, onClose);
  const remove = (whole: boolean) => () => {
    onClose();
    const said = whole ? " and everything inside" : lost && areas === 0 ? "" : `. What was inside is now ${up === null ? "at the top" : `in ${up.name}`}`;
    ui.edit({ kind: "area.remove", id: area.id, whole }, `Deleted ${area.name}${said}.`);
  };
  const where = up === null ? "the top level" : to;
  const keeps = !lost ? `You can keep what’s inside and move it to ${where}.` : areas === 0 ? "" : "You can keep the areas inside and move them to the top level. Its own metrics leave the chart.";
  return (
    <Dialog title={`Delete ${area.name}?`} onClose={shut} testID="org-delete-dialog">
      <Text variant="body">{`It has ${insideCounted(area.metrics.length, areas)} inside. ${keeps}`.trim()}</Text>
      <Text variant="body">This only takes it off the chart. Its notes stay in the files.</Text>
      <DialogActions>
        <Button kind="quiet" label="Cancel" onPress={onClose} testID="org-delete-cancel" />
        {keeps === "" ? (
          <Button kind="primary" label="Delete it" onPress={remove(true)} testID="org-delete-all" />
        ) : (
          <>
            <Button kind="quiet" label="Delete all" onPress={remove(true)} testID="org-delete-all" />
            <Button kind="primary" label="Keep what’s inside" onPress={remove(false)} testID="org-delete-keep" />
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
