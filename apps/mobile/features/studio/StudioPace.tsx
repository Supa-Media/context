import { CAST_PACES, type CastPaceName } from "@context/shared";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { PACE_LABELS } from "./studioMore";

/**
 * How fast the scene plays, drawn like the frame switch beside it: the words, the current one underlined in pencil
 * (the shared `ViewSwitch`; the grey track is under "Never" in the guide). The choice is the scene's `pace:` line, so
 * the homepage plays it at the same speed.
 */
export function StudioPace({ pace, onChange }: { pace: CastPaceName; onChange: (pace: CastPaceName) => void }) {
  return (
    <ViewSwitch
      options={CAST_PACES.map((one) => ({ value: one, label: PACE_LABELS[one] }))}
      value={pace}
      onChange={onChange}
      label="Pace"
      role="radiogroup"
      optionTestID={(one) => `studio-pace-${one}`}
      minOptionHeight={38}
    />
  );
}
