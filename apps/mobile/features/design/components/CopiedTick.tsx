import { motion } from "../tokens/motion";
import { useColors } from "../theme";
import { Icon } from "./Icon";
import { DrawOn } from "./sketch/DrawOn";

const SIZE = 14;

/** The tick a Copy button draws, from its short end, as its word turns to "Copied" (UI guide, section 6). */
export function CopiedTick({ on, primary = false }: { on: boolean; primary?: boolean }) {
  const colors = useColors();
  if (!on) return null;
  return (
    <DrawOn width={SIZE} height={SIZE} plays ms={motion.quickMs} testID="copied-tick">
      <Icon name="check" size={SIZE} color={primary ? colors.primaryLabel : colors.accent} />
    </DrawOn>
  );
}
