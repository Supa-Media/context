import { Menu } from "../../design/components/Menu";
import { baseName, displayName, folderLabel, parentPath } from "./paths";

/**
 * Several notes have the name a link names, and none is nearest: which one?
 * The shared `Menu` (UI guide 3-components, Menu), each row a note and its folder.
 */
export function WhichNoteMenu({
  paths,
  onPick,
  onDismiss,
}: {
  paths: readonly string[];
  onPick: (path: string) => void;
  onDismiss: () => void;
}) {
  return (
    <Menu<string>
      title={paths.length === 2 ? "Two notes have this name" : "Several notes have this name"}
      items={paths.map((path, index) => {
        const folder = parentPath(path).replace(/\/$/, "");
        return {
          id: path,
          label: displayName(baseName(path)),
          detail: folder === "" ? "Top of this workspace" : folder.split("/").map(folderLabel).join(" / "),
          testID: `which-note-${index}`,
        };
      })}
      onSelect={onPick}
      onDismiss={onDismiss}
    />
  );
}
