import { useMemo, useState } from "react";
import { useColors } from "./theme";

/**
 * The accent edge of a box that holds a field, while the field has the caret.
 *
 * `TextField` (`components/Input.tsx`) draws its own. This is the same mark for
 * a box that holds more than the field: a search glyph, tags, a fixed prefix or
 * a button beside the words. The field itself says `outlineStyle: "none"`, so
 * without the edge a caret is all that tells somebody on a keyboard where they
 * are. One line that changes colour and never a second ring (the owner,
 * 2026-10-14; `docs/design/ui-guide/3-components.md`, Text input).
 *
 * Put `edge` last in the style of whatever draws the border, and `marks` on the
 * `TextInput`.
 */
export function useFieldEdge() {
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  const marks = useMemo(() => ({ onFocus: () => setFocused(true), onBlur: () => setFocused(false) }), []);
  return { edge: focused ? { borderColor: colors.accent } : null, marks };
}
