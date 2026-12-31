import { useId, type ReactNode } from "react";
import { useColors } from "../theme";
import { fonts, pointerType as t, radii, space } from "../tokens";
import { Card } from "./Card";
import { TapeTag } from "./TapeTag";
import { SketchBox } from "./sketch/SketchBox";
import { useTurnedOn } from "../useEased";

const css = `
.illustrated-choice { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:${space.x6}px; margin:${space.x8}px 0 ${space.x5}px }
.illustrated-choice label { cursor:pointer; position:relative; display:grid; border-radius:${radii.popup}px }
.illustrated-choice label:hover, .illustrated-choice label:focus-within { outline:1px solid currentColor }
.illustrated-choice label:has(:focus-visible) { outline:2px solid currentColor; outline-offset:${space.x1}px }
.illustrated-choice input { position:absolute; opacity:0; pointer-events:none }
@media (max-width: 34rem) { .illustrated-choice {grid-template-columns:1fr} }
`;

type IllustratedChoiceProps<T extends string> = {
  label: string;
  options: readonly { id: T; name: string; detail: string; /** One word taped beside the name. */ tag?: string }[];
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
      {options.map(({ name, detail, id, tag }) => {
        const selected = id === value;
        const uniqueId = `choice-${group}-${id}`;
        const borderColor = selected ? c.accent : c.lineStrong;
        return (
          <label key={id}>
            <input
              type="radio"
              name={group}
              value={id}
              aria-label={tag === undefined ? name : `${name}, ${tag.toLowerCase()}`}
              aria-describedby={`${uniqueId}-detail`}
              data-testid={`${testID}-${id}`}
              disabled={disabled}
              checked={selected}
              onChange={() => onChange(id)}
            />
            <Card style={{ padding: 0, overflow: "hidden", borderColor, borderWidth: selected ? 2 : 1 }}>
              {illustration(id, selected, uniqueId)}
              <div style={{ padding: space.x6, color: c.text }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: space.x5, rowGap: space.x1 }}>
                  <PickedName name={name} picked={selected} />
                  {tag === undefined ? null : <TapeTag word={tag} seed={name} />}
                </div>
                <div id={`${uniqueId}-detail`} style={{ color: c.muted, fontSize: t.body, marginTop: space.x2, lineHeight: 1.45 }}>{detail}</div>
              </div>
            </Card>
          </label>
        );
      })}
    </div>
  );
}

/** The picked one is marked as everything picked is: the highlighter behind its name (UI guide, section 4). */
function PickedName({ name, picked }: { name: string; picked: boolean }) {
  const c = useColors();
  const arrives = useTurnedOn(picked);
  const words = <strong style={{ fontFamily: fonts.reading, fontWeight: 600, fontSize: t.title, position: "relative", color: picked ? c.pickInk : c.text }}>{name}</strong>;
  return (
    <div style={{ display: "flex" }}>
      {picked ? <SketchBox look="pick" color={c.pickWash} seed={`choice:${name}`} arrives={arrives} style={{ paddingHorizontal: space.x2, marginLeft: -space.x2 }}>{words}</SketchBox> : words}
    </div>
  );
}
