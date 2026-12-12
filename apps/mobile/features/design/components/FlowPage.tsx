import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Tex } from "../../chaos/Tex";
import { useThemedStyles, type Colors } from "../theme";
import { fonts, layout, leading, pointerType as t, space } from "../tokens";
import { CenteredScroll } from "./CenteredScroll";
import { Text } from "./Text";

/**
 * The one page every step outside the app is drawn on: sign-in's neighbours,
 * the first run, invitations, consent, links from an email, and pages that
 * report how a connection went.
 *
 * Drawn to the sign-in sketch Sayo picked (projects/context-ui-ux-guide/
 * sign-in-sketch.md, Dec 8, "looks lovely") and to the mock every screen now
 * follows (Dec 9, "build the whole app in the style of the mocks"): the page
 * ground with nothing on it but one centred column, Tex's # above a serif
 * title, a line of plain words under it, then the step. No card, no halo, no
 * tinted box, no capitals above the title, and the way out as quiet grey words.
 *
 * `width` is the column: `narrow` (about 360) for one question, `wide` (600,
 * the settings column) for a step that has a list to read.
 */
export function FlowPage({
  title,
  lede,
  mark = true,
  width = "narrow",
  children,
  links,
  foot,
  testID,
}: {
  title: string;
  /** One or two plain sentences under the title. */
  lede?: ReactNode;
  /** Tex's # with its eyes above the title. Off for a page that is all reading. */
  mark?: boolean;
  width?: "narrow" | "wide";
  children?: ReactNode;
  /** The ways out, as `TextLink tone="quiet"`, centred under the step. */
  links?: ReactNode;
  /** A small line pinned to the bottom of the page, like the legal line. */
  foot?: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.ground}>
      <CenteredScroll testID={testID}>
        <View style={[styles.column, width === "wide" ? styles.wide : styles.narrow]}>
          {mark ? <FlowMark /> : null}
          <Text role="heading" aria-level={1} style={[styles.title, mark ? null : styles.titleNoMark]}>
            {title}
          </Text>
          {lede === undefined ? null : typeof lede === "string" ? <Text style={styles.lede}>{lede}</Text> : lede}
          {children === undefined ? null : <View style={styles.step}>{children}</View>}
          {links === undefined ? null : <View style={styles.links}>{links}</View>}
        </View>
        {foot === undefined ? null : <View style={styles.foot}>{foot}</View>}
      </CenteredScroll>
    </View>
  );
}

/** The # with its googly eyes, as the sketch draws it: about 72 across. */
const MARK = 72;
/** Tex draws its bold # only at 28 and under, so it is drawn there and scaled. */
const MARK_DRAWN = 28;

/** Tex's # above a flow page's title. Light ink in both themes, as the sketch draws it. */
export function FlowMark() {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.mark} aria-hidden>
      <View style={{ transform: [{ scale: MARK / MARK_DRAWN }] }}>
        <Tex chaos={0} size={MARK_DRAWN} scheme="light" />
      </View>
    </View>
  );
}

/**
 * A sentence-case label over a group inside a flow page ("Your handle",
 * "What lands in your workspace"). Never capitals: the guide's call 5.
 */
export function FlowLabel({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return <Text style={styles.label}>{children}</Text>;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    column: {
      width: "100%",
      alignSelf: "center",
      alignItems: "center",
      paddingHorizontal: layout.gutter,
      paddingVertical: 48,
    },
    narrow: { maxWidth: 360 + layout.gutter * 2 },
    wide: { maxWidth: 600 + layout.gutter * 2 },
    mark: { width: MARK, height: MARK, alignItems: "center", justifyContent: "center", marginBottom: space.x5 },
    // The sketch's serif title: the reading face, the one serif the app ships.
    title: {
      fontFamily: fonts.reading,
      fontSize: t.h2,
      lineHeight: leading(t.h2, 1.3),
      fontWeight: "600",
      color: colors.text,
      textAlign: "center",
    },
    titleNoMark: { marginTop: space.x2 },
    lede: {
      marginTop: space.x2,
      fontSize: t.body,
      lineHeight: leading(t.body, 1.55),
      color: colors.text2,
      textAlign: "center",
    },
    // The step is the column's full width: fields, buttons and lists line up edge to edge.
    step: { alignSelf: "stretch", marginTop: space.x8, gap: space.x3 },
    links: { marginTop: space.x4, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: space.x6, rowGap: space.x2 },
    label: { marginTop: space.x3, fontSize: t.ui, fontWeight: "600", color: colors.muted },
    foot: { alignItems: "center", paddingHorizontal: layout.gutter, paddingBottom: space.x6 },
  });
