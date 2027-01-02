import { useState, type ComponentProps, type ComponentType } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { lazyView } from "../app/lazyView";
import { Tex } from "../chaos/Tex";
import { Button } from "../design/components/Button";
import { CenteredScroll } from "../design/components/CenteredScroll";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useThemedStyles, type Colors } from "../design/theme";
import { fonts, layout, leading, pointerType as t, space } from "../design/tokens";
import { TEXT_TEX_COPY as COPY, deviceOf, shownNumber, type TextTexDevice } from "./textTex";

type Code = typeof import("./TextTexCode").TextTexCode;
/**
 * Its own chunk: the encoder is 21 KB, for a screen most people never see, and two lazy screens draw this page, which would put it in everybody's first load.
 * Where it can't be loaded nothing is drawn: a reload or an error would take the number and Skip away with it.
 */
const TextTexCode: ComponentType<ComponentProps<Code>> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./TextTexCode").then((m) => m.TextTexCode, (): ComponentType<ComponentProps<Code>> => () => null))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./TextTexCode") as typeof import("./TextTexCode")).TextTexCode;

/** The device this page is drawn on, read once. */
export function currentTextTexDevice(): TextTexDevice {
  const nav = typeof navigator === "undefined" ? null : (navigator as { userAgent?: string; maxTouchPoints?: number });
  return deviceOf({ os: Platform.OS, userAgent: nav?.userAgent ?? null, touchPoints: nav?.maxTouchPoints ?? 0 });
}

/** The column of the sign-in sketch Sayo picked: about 360 wide, centred. */
const COLUMN = 360;
/** The # with its googly eyes, as the sketch draws it above the title: about 72 across. */
const MARK = 72;
/**
 * Tex draws its bold app-icon # only at 28 and under (`SMALL_FIGURE`); larger it
 * draws the thin full-size figure. The sketch's mark is the bold one, so it is
 * drawn at 28 and scaled up, which an SVG does without loss.
 */
const MARK_DRAWN = 28;

/**
 * The web "Text Tex" handoff (`textTex.ts`): one tap opens Messages with the
 * first text typed on a phone or a Mac, and a QR and the number where Messages
 * can't open. "Skip for now" carries on to the console, so nobody is trapped.
 *
 * Drawn to the sign-in sketch Sayo picked (resources/design/ui-guide/
 * sign-in-sketch.md, Dec 8, "looks lovely"; Dec 9 via Billy, t_cr3p: match it):
 * one centred column about 360 wide, Tex's # centred above a serif title, one
 * solid button, the ways out as quiet grey links, and the QR small and
 * secondary. Where Messages can't open, the QR is the one action.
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
  const styles = useThemedStyles(makeStyles);
  // A Mac without Messages set up asks for the phone's way in: the QR, under the button.
  const [qrOpen, setQrOpen] = useState(qrOpenAtStart);
  const scan = device === "other" || (device === "mac" && qrOpen);
  const tap = device !== "other" && href !== null;

  return (
    <View style={styles.ground}>
      <CenteredScroll testID="text-tex-handoff">
        <View style={styles.column}>
          {/* The light ink in both themes: the sketch's mark is Tex blue on paper and on the dark board. */}
          <View style={styles.mark} aria-hidden>
            <View style={{ transform: [{ scale: MARK / MARK_DRAWN }] }}>
              <Tex chaos={0} size={MARK_DRAWN} scheme="light" />
            </View>
          </View>
          <Text role="heading" aria-level={1} style={styles.title}>
            {COPY.heading}
          </Text>
          {tap ? (
            <Button
              label={COPY.button}
              kind="primary"
              size="lg"
              style={styles.wide}
              onPress={() => void Linking.openURL(href)}
              testID="text-tex-open"
            />
          ) : null}
          {scan ? <TexQr qr={qr} number={number} small={tap} /> : null}
          <View style={styles.links}>
            {device === "mac" && !qrOpen ? (
              <TextLink tone="quiet" label={COPY.fromPhone} onPress={() => setQrOpen(true)} testID="text-tex-from-phone" />
            ) : null}
            <TextLink tone="quiet" label={COPY.skip} onPress={onSkip} testID="text-tex-skip" />
          </View>
        </View>
      </CenteredScroll>
    </View>
  );
}

/** The QR and the number: small under the button on a Mac, the one action where Messages can't open. */
function TexQr({ qr, number, small }: { qr: string; number: string; small: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const drawn = small ? 112 : 152;
  return (
    <View style={styles.qr} testID="text-tex-qr">
      {/* The box holds its size while the code loads, so the words under it stay put. */}
      <View style={{ width: drawn, height: drawn }}>
        <TextTexCode text={qr} drawn={drawn} />
      </View>
      <Text style={styles.caption}>{COPY.underQr}</Text>
      <Text style={styles.caption}>
        {COPY.underNumber}{" "}
        <Text style={styles.number} selectable testID="text-tex-number">
          {shownNumber(number)}
        </Text>
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.noteSheet },
    column: {
      width: "100%",
      maxWidth: COLUMN + layout.gutter * 2,
      alignSelf: "center",
      alignItems: "center",
      paddingHorizontal: layout.gutter,
      paddingVertical: 48,
    },
    // The sketch's serif title: the reading face, the one serif the app ships.
    title: {
      marginTop: space.x5,
      marginBottom: space.x8,
      fontFamily: fonts.reading,
      fontSize: t.h2,
      lineHeight: leading(t.h2, 1.3),
      fontWeight: "600",
      color: colors.text,
      textAlign: "center",
    },
    mark: { width: MARK, height: MARK, alignItems: "center", justifyContent: "center" },
    // The column's full width, as the sketch's button is.
    wide: { alignSelf: "stretch" },
    links: { marginTop: space.x3, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: space.x6 },
    qr: { marginTop: space.x5, alignItems: "center", gap: space.x1 },
    caption: { marginTop: space.x1, fontSize: t.ui, color: colors.muted, textAlign: "center" },
    number: { fontWeight: "600", color: colors.text2 },
  });
