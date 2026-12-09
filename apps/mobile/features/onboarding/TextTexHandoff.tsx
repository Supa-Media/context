import { useMemo, useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { Path, Rect, Svg } from "react-native-svg";
import { Button } from "../design/components/Button";
import { CenteredScroll } from "../design/components/CenteredScroll";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useThemedStyles, type Colors } from "../design/theme";
import { space } from "../design/tokens";
import { lightColors } from "../design/tokens/colors";
import { makeGmailStyles } from "../auth/gmailFirst/gmailStyles";
import { TEXT_TEX_COPY as COPY, deviceOf, shownNumber, type TextTexDevice } from "./textTex";
import { qrPath } from "./textTexQr";

/** The device this page is drawn on, read once. */
export function currentTextTexDevice(): TextTexDevice {
  const nav = typeof navigator === "undefined" ? null : (navigator as { userAgent?: string; maxTouchPoints?: number });
  return deviceOf({ os: Platform.OS, userAgent: nav?.userAgent ?? null, touchPoints: nav?.maxTouchPoints ?? 0 });
}

/**
 * The web "Text Tex" handoff (`textTex.ts`): one tap opens Messages with the
 * first text typed on a phone or a Mac, and a QR and the number where Messages
 * can't open. "Skip for now" carries on to the console, so nobody is trapped.
 *
 * Kept to one action (Sayo, Dec 9: "simple but effective ... Screens can feel
 * cluttered"; UI/UX guide section 3): one solid full-width button with no
 * icon, and the ways out as links under it rather than boxes. Where Messages
 * can't open, the QR is the one action and there is no button. No line under
 * the heading: the button (or "Scan to text Tex") already says what to do
 * (Billy, t_cr3p, 9:53 AM ET Dec 9: Sayo left the words to Urkel too).
 */
export function TextTexHandoff({
  device,
  href,
  qr,
  number,
  onSkip,
  qrOpenAtStart = false,
}: {
  device: TextTexDevice;
  href: string | null;
  qr: string;
  number: string;
  onSkip: () => void;
  /** A fixture's Mac shot with the QR already open. */
  qrOpenAtStart?: boolean;
}) {
  const styles = useThemedStyles(makeGmailStyles);
  const own = useThemedStyles(makeStyles);
  // A Mac without Messages set up asks for the phone's way in: the QR, under the button.
  const [qrOpen, setQrOpen] = useState(qrOpenAtStart);
  const scan = device === "other" || (device === "mac" && qrOpen);
  const tap = device !== "other" && href !== null;

  return (
    <View style={styles.ground}>
      <CenteredScroll testID="text-tex-handoff">
        <View style={styles.form}>
          <Text variant="mark" style={styles.mark}>
            Context
            <Text variant="mark" style={styles.markSuffix}>
              .lc
            </Text>
          </Text>
          <Text role="heading" aria-level={1} style={styles.pitch}>
            {COPY.heading}
          </Text>
          {tap ? (
            <View style={styles.primaryRow}>
              <Button
                label={COPY.button}
                kind="primary"
                size="lg"
                style={own.wide}
                onPress={() => void Linking.openURL(href)}
                testID="text-tex-open"
              />
            </View>
          ) : null}
          {scan ? <TexQr qr={qr} number={number} /> : null}
          <View style={own.links}>
            {device === "mac" && !qrOpen ? (
              <TextLink
                label={COPY.fromPhone}
                onPress={() => setQrOpen(true)}
                style={own.link}
                testID="text-tex-from-phone"
              />
            ) : null}
            <TextLink label={COPY.skip} onPress={onSkip} style={own.link} testID="text-tex-skip" />
          </View>
        </View>
      </CenteredScroll>
    </View>
  );
}

function TexQr({ qr, number }: { qr: string; number: string }) {
  const own = useThemedStyles(makeStyles);
  const { size, d } = useMemo(() => qrPath(qr), [qr]);
  const quiet = 2;
  return (
    <View style={own.qr} testID="text-tex-qr">
      <Svg width={160} height={160} viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`} accessibilityLabel={COPY.underQr}>
        {/* Ink on paper from the light palette in either theme: a scanner reads dark on light, and an inverted code fails on many phones. */}
        <Rect x={-quiet} y={-quiet} width={size + quiet * 2} height={size + quiet * 2} fill={lightColors.ground} />
        <Path d={d} fill={lightColors.text} />
      </Svg>
      <Text variant="foot" style={own.caption}>
        {COPY.underQr}
      </Text>
      <Text style={own.numberLine}>
        <Text style={own.muted}>{COPY.underNumber} </Text>
        <Text style={own.number} selectable testID="text-tex-number">
          {shownNumber(number)}
        </Text>
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The ways out sit on one line under the action, left with the column; they wrap on a narrow phone.
    // Full column width, as on the sign-in pages: one block, one thing to press.
    wide: { alignSelf: "stretch" },
    links: { marginTop: space.x3, flexDirection: "row", flexWrap: "wrap", columnGap: space.x6 },
    // A 44 touch target around the words (guide section 3).
    link: { minHeight: 44, paddingVertical: 12 },
    qr: { marginTop: space.x6, alignItems: "flex-start" },
    caption: { marginTop: space.x3, color: colors.text2 },
    numberLine: { marginTop: space.x1 },
    muted: { color: colors.text2 },
    number: { fontWeight: "600", color: colors.text },
  });
