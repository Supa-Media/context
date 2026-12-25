import { Icon, type IconName } from "../../design/components/Icon";
import type { MenuItem } from "../files/menuItem";
import { useColors } from "../../design/theme";

/** What this person can begin from a list; each is absent where they cannot. */
export interface Makes {
  note?: { onPress: () => void; onIntent?: () => void };
  folder?: () => void;
  record?: () => void;
  photo?: () => void;
}

export type MakeId = "note" | "folder" | "record" | "photo";

const WORDS: Record<MakeId, { label: string; icon: IconName }> = {
  note: { label: "New note", icon: "compose" },
  folder: { label: "New folder", icon: "folderPlus" },
  record: { label: "Record a meeting", icon: "mic" },
  photo: { label: "Add a photo", icon: "attach" },
};

/** Which of them there are, in the order both menus say them. */
export function makeIds(makes: Makes, withNote: boolean): MakeId[] {
  return (["note", "folder", "record", "photo"] as const).filter((id) => makes[id] !== undefined && (withNote || id !== "note"));
}

export const makeItem = (id: MakeId): MenuItem<MakeId> => ({ id, label: WORDS[id].label, leading: <InkIcon name={WORDS[id].icon} />, testID: `phone-make-${id}` });

export function runMake(makes: Makes, id: MakeId): void {
  if (id === "note") makes.note?.onPress();
  else makes[id]?.();
}

/** A drawing in the words' own ink: in the phone's menus only words that lead somewhere are blue. */
export function InkIcon({ name, size = 20, quiet = false }: { name: IconName; size?: number; quiet?: boolean }) {
  const colors = useColors();
  return <Icon name={name} size={size} color={quiet ? colors.muted : colors.text} />;
}
