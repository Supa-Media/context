import { memo } from "react";
import { G, Path, Svg } from "react-native-svg";
import { useScheme } from "../../../design/theme";
import { texColors } from "../../../design/tokens/landingColors";
import { JOB_ICON_VIEW_BOX, inkFor } from "../../files/jobIcons/geometry";
import { settingsStrokes, type SettingsIconName } from "./settingsDrawings";

/** Every settings icon is drawn at this size. */
export const SETTINGS_ICON_SIZE = 20;

/** A settings row's icon: the file list's brush, in Tex blue. Decorative: the row says the words. */
export const SettingsIcon = memo(function SettingsIcon({ name, size = SETTINGS_ICON_SIZE }: { name: SettingsIconName; size?: number }) {
  const ink = texColors[useScheme()].ink;
  const { width } = inkFor(size);
  return (
    <Svg width={size} height={size} viewBox={JOB_ICON_VIEW_BOX} fill="none" aria-hidden testID={`settings-icon-${name}`}>
      <G stroke={ink} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {settingsStrokes(name).map((stroke, index) => (
          <Path key={index} d={stroke.d} />
        ))}
      </G>
    </Svg>
  );
});
