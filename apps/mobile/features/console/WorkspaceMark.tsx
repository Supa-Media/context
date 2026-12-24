import type { DotTone } from "../design/components/Dot";
import { FaceView } from "./faces/PersonFace";
import type { MarkIcon } from "./useWorkspaceIcons";

/**
 * A workspace's picture: the owner's photo or emoji, else a brush drawing on a
 * ground colour from its name. The same shared face a person has
 * (`faces/PersonFace`), round, at the guide's sizes (UI/UX guide,
 * 3-components, "Someone's picture"): never a letter tile, never a dot or a
 * ring (Sayo, Dec 9 and Dec 10).
 *
 * `tone` is the workspace's storage status. It is no longer painted on the
 * picture: status is words where status is read, and a coloured ring on a
 * face is the dot the guide retired. The prop stays so callers keep passing
 * what they hold.
 *
 * It never fetches: a photo arrives already resolved by `useWorkspaceIcons`.
 */
export function WorkspaceMark({
  label,
  icon,
  size = 20,
}: {
  label: string;
  tone?: DotTone;
  /** The owner's choice, resolved. Absent, or a photo still loading, is a brush drawing. */
  icon?: MarkIcon;
  /** 20 in lists; the phone's top-left account button draws it larger. */
  size?: number;
}) {
  return <FaceView face={icon} name={label} size={size} testID="workspace-mark" />;
}
