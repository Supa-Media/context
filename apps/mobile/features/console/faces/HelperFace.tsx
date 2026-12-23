/**
 * A bot's helper (a Claude Code session it started) is its bot's work, so it is drawn as its bot: the bot's own logo
 * or character, never the app it runs in (a Claude mark) or a robot (Seyi, 2026-12-05, replacing the helper's mark with
 * its bot at the corner). `helper` stays for the callers that name which helper it is; nothing here draws it.
 */

import { StyleSheet, View } from "react-native";
import { useThemedStyles, type Colors } from "../../design/theme";
import { OwnerFace, type Face } from "../files/folderPage/Glyphs";

export function HelperFace({ via, size, dim = false }: { helper?: string; via: Face; size: number; dim?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[{ width: size, height: size }, dim && styles.dim]} testID="helper-face" aria-hidden>
      <OwnerFace face={via} size={size} />
    </View>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    dim: { opacity: 0.55 },
  });
