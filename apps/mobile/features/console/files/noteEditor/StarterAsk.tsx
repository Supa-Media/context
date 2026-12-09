import { View } from "react-native";
import { ASK_BUTTON } from "@context/shared/src/starterNotes.cjs";
import { Button } from "../../../design/components/Button";
import { useThemedStyles } from "../../../design/theme";
import { useOpenPanelApp } from "../../aside/openPanelApp";
import { makeStyles } from "./styles";
import { isAskStarter } from "./starterLine";

/**
 * The Ask Tex starter's one button (SUPA-205): the main action, a regular solid
 * button (UI guide section 3), that opens Tex in the side panel the way the
 * rail's Tex button does (`aside/openPanel.ts`); on a phone, Tex's own page.
 * Drawn only on the Ask Tex starter. No pill, no pop-up, no tour.
 */
export function StarterAsk({
  text,
  path,
  gutter,
  compact,
}: {
  text: string;
  path: string | null;
  gutter: number;
  compact: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const open = useOpenPanelApp();
  if (!isAskStarter(text, path)) return null;
  return (
    <View style={[styles.starterAsk, { paddingLeft: gutter, paddingRight: gutter }]} testID="note-starter-ask">
      <Button kind="primary" size={compact ? "lg" : "md"} label={ASK_BUTTON} onPress={() => open("tex")} testID="note-starter-ask-button" />
    </View>
  );
}
