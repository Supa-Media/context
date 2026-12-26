import { StyleSheet, View } from "react-native";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { layout, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";

/** Over Tex's words on a phone's page, where there is no bubble to say whose they are. */
export function TexSays() {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.who}>
      <View style={styles.face}>
        <Icon name="sparkle" size={16} color={useColors().text2} />
      </View>
      <Text style={styles.name}>Tex</Text>
    </View>
  );
}

const FACE = 28;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    who: { flexDirection: "row", alignItems: "center", gap: space.x2, marginTop: space.x1, marginBottom: space.x1 },
    face: { width: FACE, height: FACE, borderRadius: radii.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface3 },
    name: { fontSize: layout.phoneRowMeta, lineHeight: 18, fontWeight: "600", color: colors.text2 },
  });
