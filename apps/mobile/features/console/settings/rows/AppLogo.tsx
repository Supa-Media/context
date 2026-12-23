import { Path, Svg } from "react-native-svg";
import { useColors } from "../../../design/theme";
import { APP_LOGOS, type AppLogoName } from "./appLogos";

/** An app's own logo at a settings row's icon size. Decorative: the row says the name. */
export function AppLogo({ name, size = 20 }: { name: AppLogoName; size?: number }) {
  const colors = useColors();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden testID={`app-logo-${name}`}>
      {APP_LOGOS[name].map((path, index) => (
        <Path key={index} d={path.d} fill={path.fill ?? colors.text} />
      ))}
    </Svg>
  );
}
