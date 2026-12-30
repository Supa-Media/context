import { Icon, type IconName } from "../../design/components/Icon";
import type { MenuItem } from "../files/menuItem";
import { useColors } from "../../design/theme";

/** What this person can begin from a list; each is absent where they cannot. */
export interface Makes {
  note?: { onPress: () => void; onIntent?: () => void };
  folder?: () => void;
  record?: () => void;
  photo?: () => void;
  /** A new CSV (the corner + words it New table). */
  csv?: () => void;
  /** A new drawing, offered by the phone's New key and a computer's corner +. */
  drawing?: () => void;
}

export type MakeId = "folder" | "record" | "photo";

const WORDS: Record<MakeId, { label: string; icon: IconName }> = {
  folder: { label: "New folder", icon: "folderPlus" },
  record: { label: "Record a meeting", icon: "mic" },
  photo: { label: "Add a photo", icon: "attach" },
};

/** Which of them the three dots over Home offer, in order. A note and a CSV are the New key's. */
export function makeIds(makes: Makes): MakeId[] {
  return (["folder", "record", "photo"] as const).filter((id) => makes[id] !== undefined);
}

export const makeItem = (id: MakeId): MenuItem<MakeId> => ({ id, label: WORDS[id].label, leading: <InkIcon name={WORDS[id].icon} />, testID: `phone-make-${id}` });

/** A drawing in the words' own ink: in the phone's menus only words that lead somewhere are blue. */
export function InkIcon({ name, size = 20, quiet = false }: { name: IconName; size?: number; quiet?: boolean }) {
  const colors = useColors();
  return <Icon name={name} size={size} color={quiet ? colors.muted : colors.text} />;
}
