import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { CenteredScroll } from "../../design/components/CenteredScroll";
import { Text } from "../../design/components/Text";
import { Tex } from "../../chaos/Tex";
import { fonts, layout, leading, pointerType as t, radii, space, tracking } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";

/** Tex's # above every step's title, drawn with the sketch's face. Still for now: the sketch's motion is a later step. */
const MARK_SIZE = 76;

/**
 * The one sign-in's page (step 3, the sign-in sketch): Tex's mark and one centred column about 360 wide, nothing
 * else. Every step (welcome, code, name, Google's steps) draws inside it. `legal` puts the terms line at the
 * bottom edge, on the steps where continuing can make an account (welcome, Google's phone step).
 */
export function OneSignInFrame({ children, testID, legal = false }: { children: ReactNode; testID?: string; legal?: boolean }) {
  const styles = useThemedStyles(makeOneSignInStyles);
  const router = useRouter();
  return (
    <View style={styles.ground}>
      <CenteredScroll testID={testID}>
        <View style={styles.body}>
          <View style={styles.column}>
            <View style={styles.mark} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Tex chaos={0} size={MARK_SIZE} face="sketch" testID="one-sign-in-mark" />
            </View>
            {children}
          </View>
        </View>
        {legal ? <Text variant="foot" style={styles.legal}>
          By continuing you agree to the{" "}
          <Text variant="foot" role="link" style={styles.legalLink} onPress={() => router.push("/terms")}>
            Terms
          </Text>{" "}
          and{" "}
          <Text variant="foot" role="link" style={styles.legalLink} onPress={() => router.push("/privacy")}>
            Privacy Policy
          </Text>
          .
        </Text> : null}
      </CenteredScroll>
    </View>
  );
}

/** The "or" between two thin lines. */
export function OrDivider() {
  const styles = useThemedStyles(makeOneSignInStyles);
  return (
    <View style={styles.orRow} aria-hidden>
      <View style={styles.orLine} />
      <Text variant="foot" style={styles.orWord}>
        or
      </Text>
      <View style={styles.orLine} />
    </View>
  );
}

/** One shape for the Google button, the field and the main button: 48 tall, 10 corners, the column's width. */
export const BLOCK_HEIGHT = 48;

export const makeOneSignInStyles = (colors: Colors) =>
  StyleSheet.create({
    // The page colour the rest of the app has (Dev, 2026-12-24): the note sheet, never the bare `ground`.
    ground: { flex: 1, backgroundColor: colors.noteSheet },
    body: { flexGrow: 1, justifyContent: "center" },
    column: {
      width: "100%",
      maxWidth: 360 + layout.gutter * 2,
      alignSelf: "center",
      paddingHorizontal: layout.gutter,
      paddingVertical: space.x8,
    },
    mark: { alignSelf: "center", width: MARK_SIZE, height: MARK_SIZE, marginBottom: space.x4 },
    title: {
      // The guide's serif titles over a sans interface (R1), as the sketch draws them.
      fontFamily: fonts.reading,
      textAlign: "center",
      fontSize: t.h2,
      lineHeight: leading(26, 1.25),
      letterSpacing: tracking(26, -0.015),
      fontWeight: "600",
      color: colors.text,
      // Web-only, and not in React Native's types: a title of two lines never leaves one word on the second.
      ...({ textWrap: "balance" } as object),
    },
    sub: { marginTop: space.x3, textAlign: "center", color: colors.text2, lineHeight: leading(12.5, 1.5), ...({ textWrap: "pretty" } as object) },
    strong: { fontWeight: "600", color: colors.text },
    // CodeBoxes pins its row to the start; centring the wrapper centres the boxes in the column.
    codeRow: { alignSelf: "center" },
    working: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.x3 },
    first: { marginTop: space.x6 },
    gap: { marginTop: space.x4 },
    block: { alignSelf: "stretch", justifyContent: "center", height: BLOCK_HEIGHT, borderRadius: radii.control },
    orRow: { flexDirection: "row", alignItems: "center", gap: space.x3, marginVertical: space.x4 },
    orLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
    orWord: { color: colors.muted },
    error: { marginTop: space.x3, textAlign: "center", ...({ textWrap: "balance" } as object) },
    status: { marginTop: space.x3, textAlign: "center", color: colors.muted, ...({ textWrap: "balance" } as object) },
    links: { marginTop: space.x4, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: space.x6 },
    legal: {
      textAlign: "center",
      color: colors.muted,
      paddingHorizontal: layout.gutter,
      paddingTop: space.x4,
      paddingBottom: space.x5,
      lineHeight: leading(12.5, 1.5),
    },
    // Links at rest carry no underline (UI guide; the sketch draws the legal line plain).
    legalLink: { color: colors.muted },
    // Links at rest carry no underline (UI guide; banned list, Dec 9). The shared TextLink drops it for every caller
    // in #669; until that lands, the sign-in's own links draw it off here.
    plainLink: { textDecorationLine: "none" },
  });
