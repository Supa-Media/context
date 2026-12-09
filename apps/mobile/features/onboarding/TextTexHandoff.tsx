import { useMemo, useState } from "react";
import { Linking, Platform, View } from "react-native";
import { Path, Rect, Svg } from "react-native-svg";
import { Button } from "../design/components/Button";
import { CenteredScroll } from "../design/components/CenteredScroll";
import { Icon } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { useColors, useThemedStyles } from "../design/theme";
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
  const colors = useColors();
  const styles = useThemedStyles(makeGmailStyles);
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
          <Text style={styles.body}>{tap ? COPY.bodyTap : COPY.bodyScan}</Text>
          {tap ? (
            <View style={styles.primaryRow}>
              <Button
                label={COPY.button}
                variant="accent"
                leading={<Icon name="chat" size={18} color={colors.ink} />}
                onPress={() => void Linking.openURL(href)}
                testID="text-tex-open"
              />
            </View>
          ) : null}
          {scan ? <TexQr qr={qr} number={number} /> : null}
          <View style={styles.primaryRow}>
            {device === "mac" && !qrOpen ? (
              <Button label={COPY.fromPhone} kind="quiet" onPress={() => setQrOpen(true)} testID="text-tex-from-phone" />
            ) : null}
            <Button label={COPY.skip} kind="quiet" onPress={onSkip} testID="text-tex-skip" />
          </View>
        </View>
      </CenteredScroll>
    </View>
  );
}

function TexQr({ qr, number }: { qr: string; number: string }) {
  const colors = useColors();
  const styles = useThemedStyles(makeGmailStyles);
  const { size, d } = useMemo(() => qrPath(qr), [qr]);
  const quiet = 2;
  return (
    <View style={[styles.primaryRow, { alignItems: "center" }]} testID="text-tex-qr">
      <Svg width={184} height={184} viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`} accessibilityLabel={COPY.underQr}>
        {/* Ink on paper from the light palette in either theme: a scanner reads dark on light, and an inverted code fails on many phones. */}
        <Rect x={-quiet} y={-quiet} width={size + quiet * 2} height={size + quiet * 2} fill={lightColors.ground} />
        <Path d={d} fill={lightColors.text} />
      </Svg>
      <Text variant="foot" style={styles.foot}>
        {COPY.underQr}
      </Text>
      <Text variant="foot" style={[styles.foot, { color: colors.text2 }]}>
        {COPY.underNumber}
      </Text>
      <Text style={styles.strong} selectable testID="text-tex-number">
        {shownNumber(number)}
      </Text>
    </View>
  );
}
