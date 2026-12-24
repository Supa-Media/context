import { Menu } from "../../design/components/Menu";
import type { LinkRect } from "./linkRect";
import { baseName, displayName, folderLabel, parentPath } from "./paths";

/**
 * Several notes have the name a link names, and none is nearest: which one?
 * The shared `Menu` (UI guide 3-components, Menu), each row a note and its folder.
 */
export function WhichNoteMenu({
  name,
  paths,
  anchor,
  onPick,
  onDismiss,
}: {
  /** What the link says. The heading, with the sentence under it, which the heading line is too narrow for. */
  name: string;
  paths: readonly string[];
  /** The link that was pressed. Absent from the Not found page, and the menu then sits at the top. */
  anchor?: LinkRect;
  onPick: (path: string) => void;
  onDismiss: () => void;
}) {
  return (
    <Menu<string>
      title={name}
      titleDetail={paths.length === 2 ? "Two notes have this name" : "Several notes have this name"}
      items={paths.map((path, index) => {
        const folder = parentPath(path).replace(/\/$/, "");
        return {
          id: path,
          label: displayName(baseName(path)),
          detail: folder === "" ? "Top of this workspace" : folder.split("/").map(folderLabel).join(" / "),
          testID: `which-note-${index}`,
        };
      })}
      {...(anchor === undefined ? {} : { anchor })}
      onSelect={onPick}
      onDismiss={onDismiss}
    />
  );
}
