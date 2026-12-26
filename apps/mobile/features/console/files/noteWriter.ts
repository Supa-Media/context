import type { Presence } from "../presence/presenceContract";
import type { FileBrowser } from "./browser";

/** A change to the open note, through the room when there is one; why not, or `null`. */
export function noteWriter(
  files: FileBrowser,
  presence: Presence | undefined,
): ((change: (current: string) => { text: string } | string) => string | null) | undefined {
  if (!files.canEdit) return undefined;
  return (change) => {
    const shared = presence?.collaboration;
    const current = shared?.text ?? files.editor.draft;
    const changed = change(current);
    if (typeof changed === "string") return changed;
    if (changed.text === current) return null;
    if (shared !== undefined) shared.onVersionedChange(changed.text, shared.revision);
    else files.setDraft(changed.text);
    return null;
  };
}
