import { useId, type ReactNode } from "react";
import { useColors } from "../theme";
import { fonts, pointerType as t, radii, space } from "../tokens";
import { Card } from "./Card";
import { Icon } from "./Icon";

const css = `
.illustrated-choice { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:${space.x6}px; margin:${space.x8}px 0 ${space.x5}px }
.illustrated-choice label { cursor:pointer; position:relative; display:grid; border-radius:${radii.popup}px }
.illustrated-choice label:hover, .illustrated-choice label:focus-within { outline:1px solid currentColor }
.illustrated-choice label:has(:focus-visible) { outline:2px solid currentColor; outline-offset:${space.x1}px }
.illustrated-choice input { position:absolute; opacity:0; pointer-events:none }
.illustrated-choice-mark { float:right;display:grid;place-items:center;border-radius:50%;width:${space.x5}px;height:${space.x5}px;margin-top:${space.x1}px }
@media (max-width: 34rem) { .illustrated-choice {grid-template-columns:1fr} }
`;

type IllustratedChoiceProps<T extends string> = {
  label: string;
  options: readonly { id: T; name: string; detail: string }[];
  value: T;
  disabled?: boolean;
  testID: string;
  onChange: (id: T) => void;
  illustration: (id: T, selected: boolean, uniqueId: string) => ReactNode;
};

/** A responsive pair of illustrated cards with native radio keyboard navigation. */
export function IllustratedChoice<T extends string>({
  label, options, value, disabled, testID, onChange, illustration,
}: IllustratedChoiceProps<T>) {
  const c = useColors();
  const group = useId().replace(/[^a-z0-9]/gi, "");
  return (
    <div className="illustrated-choice" role="radiogroup" aria-label={label} style={{ color: c.accent }}>
      <style>{css}</style>
      {options.map(({ name, detail, id }) => {
        const selected = id === value;
        const uniqueId = `choice-${group}-${id}`;
        const borderColor = selected ? c.accent : c.lineStrong;
        return (
          <label key={id}>
            <input
              type="radio"
              name={group}
              value={id}
              aria-label={name}
              aria-describedby={`${uniqueId}-detail`}
              data-testid={`${testID}-${id}`}
              disabled={disabled}
              checked={selected}
              onChange={() => onChange(id)}
            />
            <Card style={{ padding: 0, overflow: "hidden", borderColor, borderWidth: selected ? 2 : 1 }}>
              {illustration(id, selected, uniqueId)}
              <div style={{ padding: space.x6, color: c.text }}>
                <span aria-hidden className="illustrated-choice-mark" style={{ border: `1px solid ${borderColor}` }}>
                  {selected ? <Icon name="check" size={16} color={c.accent} bold /> : null}
                </span>
                <strong style={{ fontFamily: fonts.reading, fontWeight: 600, fontSize: t.title }}>{name}</strong>
                <div id={`${uniqueId}-detail`} style={{ color: c.muted, fontSize: t.body, marginTop: space.x2, lineHeight: 1.45 }}>{detail}</div>
              </div>
            </Card>
          </label>
        );
      })}
    </div>
  );
}
