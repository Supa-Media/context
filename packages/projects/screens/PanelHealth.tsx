/** A project's health under its title in the side panel, in the words its row and card use. */

import type { FolderAppViews } from "@context/sdk/folder";
import { StatusWords } from "@context/sdk/screens";
import { useCardLifecycle } from "./logic/cardLifecycle";
import { healthWordsOf } from "./logic/healthWords";

export const PanelHealth: FolderAppViews["panel"]["Health"] = function PanelHealth({ item, now, done, source }) {
  const lifecycle = useCardLifecycle(source, item.path, item.kind === "folder" ? "folder" : "note");
  const health = healthWordsOf(item, now, done, source, lifecycle);
  return (
    <StatusWords tone={health.tone} variant="meta" testID="task-panel-health">
      {health.words}
    </StatusWords>
  );
};
