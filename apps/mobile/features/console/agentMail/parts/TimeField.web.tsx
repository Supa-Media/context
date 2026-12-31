/** A day and time to pick: the platform's own input, as a sheet's date cell has (`files/sheet/DateField.web.tsx`), in the kit's field frame. */

import { useState } from "react";
import { useFieldFont } from "../../../design/fieldFont";
import { useColors, useScheme } from "../../../design/theme";
import { fonts, pointerType, radii, space } from "../../../design/tokens";
import { useMailLook } from "./look";

export const PICKS_TIME = true;

export function TimeField({ value, min, label, onChange, onEscape, onSubmit }: { value: string; min: string; label: string; onChange: (value: string) => void; onEscape: () => void; onSubmit: () => void }) {
  const colors = useColors();
  const scheme = useScheme();
  const look = useMailLook();
  const font = useFieldFont(pointerType.ui);
  const [focused, setFocused] = useState(false);
  return (
    <input
      type="datetime-local"
      autoFocus
      aria-label={label}
      value={value}
      min={min}
      onChange={(event) => onChange(event.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // It closes this box alone: the page's own Escape leaves one that was handled (`data/useEscape.ts`).
          event.preventDefault();
          onEscape();
        } else if (event.key === "Enter") onSubmit();
      }}
      data-testid="agent-mail-ask-when"
      style={{
        height: look.compact ? 44 : 36,
        boxSizing: "border-box",
        alignSelf: "flex-start",
        padding: `0 ${space.x3}px`,
        border: `1px solid ${focused ? colors.accent : colors.controlLine}`,
        outline: "none",
        borderRadius: radii.control,
        background: "transparent",
        // The picker the browser draws follows this, so it is not a white panel on the dark app.
        colorScheme: scheme,
        color: colors.text,
        fontFamily: fonts.body,
        fontSize: font?.fontSize ?? pointerType.ui,
      }}
    />
  );
}
