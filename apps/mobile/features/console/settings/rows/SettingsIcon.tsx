import { memo } from "react";
import { G, Path, Svg } from "react-native-svg";
import { useScheme } from "../../../design/theme";
import { texColors } from "../../../design/tokens/landingColors";
import { JOB_ICON_VIEW_BOX, inkFor } from "../../files/jobIcons/geometry";
import { settingsStrokes, type SettingsIconName } from "./settingsDrawings";

/** Every settings icon is drawn at this size. */
export const SETTINGS_ICON_SIZE = 20;

/** A settings row's icon: the file list's brush, in Tex blue unless it sits in a link and takes its `color`. Decorative: the row says the words. */
export const SettingsIcon = memo(function SettingsIcon({ name, size = SETTINGS_ICON_SIZE, color }: { name: SettingsIconName; size?: number; color?: string }) {
  const scheme = useScheme();
  const ink = color ?? texColors[scheme].ink;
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
