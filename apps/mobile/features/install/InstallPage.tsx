import { useState } from "react";
import { Linking, Pressable, StyleSheet, Text as RNText, View, useWindowDimensions, type ViewStyle } from "react-native";
import { Link } from "expo-router";
import { ScreenScroll } from "../app/Screen";
import { Banner } from "../design/components/Banner";
import { writeClipboard } from "../design/clipboard";
import { ViewSwitch } from "../console/files/folderPage/Head";
import type { FolderPageView } from "../console/files/folderPage/model";
import { Button } from "../design/components/Button";
import { writeClipboard } from "../design/clipboard";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { fonts, leading, pointerType as t, space } from "../design/tokens";
import { PLATFORM_ORIGIN } from "../site/host";
import {
  AGENT_CARD_LEAD,
  AGENT_CARD_TITLE,
  INSTALL_FOOT,
  INSTALL_LEAD,
  INSTALL_SECTIONS,
  INSTALL_TITLE,
  agentInstructions,
  sectionFor,
  type InstallLink,
  type InstallStep,
  type InstallTab,
} from "./installGuide";
import { radii } from "../design/tokens/radii";

/** Below this the tabs use their short labels and code wraps rather than scrolls. */
const NARROW_PX = 520;

/**
 * `context.lc/download`: how to put Context on a Mac, a Linux computer or a
 * headless server so Tex can run jobs there, and a block of instructions to
 * hand a coding agent instead. Public, no sign-in. The words live in
 * `installGuide.ts`; this file only draws them.
 */
export function InstallPage({ initialTab = "mac" }: { initialTab?: InstallTab }) {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const narrow = width < NARROW_PX;
  const [tab, setTab] = useState<InstallTab>(initialTab);
  const [showPrompt, setShowPrompt] = useState(false);
  const section = sectionFor(tab);

  return (
    <ScreenScroll style={styles.ground} contentContainerStyle={styles.scroll}>
      <View style={styles.wrap}>
        <View style={styles.nav}>
          <Link href="/" style={styles.brand} accessibilityLabel="Context home">
            Context.lc
          </Link>
        </View>

        <RNText role="heading" aria-level={1} style={styles.title}>
          {INSTALL_TITLE}
        </RNText>
        <RNText style={styles.lead}>{INSTALL_LEAD}</RNText>

        {/* ViewSwitch is typed for the folder's views; the install tabs ride the same pencil underline. */}
        <View style={styles.tabs}>
          <ViewSwitch
            view={tab as unknown as FolderPageView}
            onChange={(next) => setTab(next as unknown as InstallTab)}
            compact={narrow}
            views={INSTALL_SECTIONS.map((s) => ({
              view: s.tab as unknown as FolderPageView,
              label: narrow ? s.shortLabel : s.label,
            }))}
          />
        </View>

        {section.intro ? <RNText style={[styles.body, styles.intro]}>{section.intro}</RNText> : null}

        <View style={styles.steps} testID={`install-steps-${tab}`}>
          {section.steps.map((step, i) => (
            <Step key={step.title} n={i + 1} step={step} narrow={narrow} />
          ))}
        </View>

        {section.aside ? (
          <Banner style={{ marginTop: 20 }}>
            <RNText style={styles.small}>
              {section.aside}
              {section.asideLinks?.map((link, i) => (
                <RNText key={link.href}>
                  {i === 0 ? " " : " · "}
                  <RNText style={styles.link} onPress={() => openDownload(link.href)}>
                    {link.label}
                  </RNText>
                </RNText>
              ))}
            </RNText>
          </Banner>
        ) : null}

        <View style={styles.agent} testID="install-agent">
          <RNText style={styles.agentTitle}>{AGENT_CARD_TITLE}</RNText>
          <RNText style={styles.small}>{AGENT_CARD_LEAD}</RNText>
          <CopyButton text={agentInstructions(tab)} label="Copy instructions" testID="install-agent-copy" />
          <Pressable onPress={() => setShowPrompt((v) => !v)} accessibilityRole="button" testID="install-agent-toggle">
            <RNText style={[styles.small, styles.link]}>{showPrompt ? "Hide them" : "Show them"}</RNText>
          </Pressable>
          {showPrompt ? (
            <RNText selectable style={styles.prompt} testID="install-agent-text">
              {agentInstructions(tab)}
            </RNText>
          ) : null}
        </View>

        <RNText style={[styles.small, styles.foot]}>{INSTALL_FOOT}</RNText>
      </View>
    </ScreenScroll>
  );
}

function Step({ n, step, narrow }: { n: number; step: InstallStep; narrow: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.step}>
      <View style={styles.num}>
        <RNText style={styles.numText}>{n}</RNText>
      </View>
      <View style={styles.stepBody}>
        <RNText style={styles.stepTitle}>{step.title}</RNText>
        {step.body && !step.commands ? <RNText style={styles.body}>{step.body}</RNText> : null}
        {step.links ? (
          <View style={styles.buttons}>
            {step.links.map((link) => (
              <DownloadButton key={link.href} link={link} />
            ))}
          </View>
        ) : null}
        {step.commands ? <Code lines={step.commands} narrow={narrow} /> : null}
        {step.body && step.commands ? <RNText style={styles.body}>{step.body}</RNText> : null}
        {step.note ? <RNText style={styles.small}>{step.note}</RNText> : null}
      </View>
    </View>
  );
}

function Code({ lines, narrow }: { lines: readonly string[]; narrow: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.code}>
      <RNText selectable style={[styles.codeText, narrow ? styles.codeWrap : null]}>
        {lines.map((line, i) => (
          <RNText key={line}>
            {i > 0 ? "\n" : ""}
            <RNText style={{ color: colors.muted }}>{"$ "}</RNText>
            {line}
          </RNText>
        ))}
      </RNText>
      <View style={styles.codeCopy}>
        <CopyButton text={lines.join("\n")} label="Copy" small />
      </View>
    </View>
  );
}

function CopyButton({ text, label, primary = false, small = false, style, testID }: { text: string; label: string; primary?: boolean; small?: boolean; style?: ViewStyle; testID?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await writeClipboard(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };
  return (
    <Button
      label={copied ? "Copied" : label}
      kind={primary ? "primary" : "quiet"}
      size={small ? "sm" : "md"}
      style={style}
      onPress={() => void copy()}
      testID={testID}
    />
  );
}

function DownloadButton({ link }: { link: InstallLink }) {
  return <Button label={link.label} kind={link.primary ? "primary" : "quiet"} onPress={() => openDownload(link.href)} />;
}

/** The router redirects these to the newest release; they are not app routes. */
function openDownload(href: string) {
  void Linking.openURL(`${PLATFORM_ORIGIN}${href}`).catch(() => {});
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    scroll: { minHeight: "100%" },
    wrap: { width: "100%", maxWidth: 760, alignSelf: "center", paddingHorizontal: 16, paddingTop: 24, paddingBottom: 72 },
    nav: { minHeight: 44, flexDirection: "row", alignItems: "center", marginBottom: 40 },
    brand: { fontFamily: fonts.display, fontSize: t.lede, fontWeight: "600", color: colors.text, textDecorationLine: "none" },
    title: { fontFamily: fonts.reading, fontSize: t.title, lineHeight: leading(t.title, 1.25), fontWeight: "600", letterSpacing: -0.3, color: colors.text, marginBottom: 8 },
    lead: { fontFamily: fonts.body, fontSize: t.body, lineHeight: leading(t.body, 1.5), color: colors.text2, marginBottom: 24, maxWidth: 580 },
    tabs: { marginBottom: 22 },
    intro: { marginBottom: 18 },
    steps: { gap: 20 },
    step: { flexDirection: "row", gap: 12 },
    num: { width: 16 },
    numText: { fontFamily: fonts.body, fontSize: t.lede, lineHeight: leading(t.lede, 1.45), color: colors.muted },
    stepBody: { flex: 1, minWidth: 0, gap: 6 },
    stepTitle: { fontFamily: fonts.body, fontSize: t.lede, lineHeight: leading(t.lede, 1.45), fontWeight: "600", color: colors.text },
    body: { fontFamily: fonts.body, fontSize: t.lede, lineHeight: leading(t.lede, 1.5), color: colors.text2 },
    small: { fontFamily: fonts.body, fontSize: t.ui, lineHeight: leading(t.ui, 1.45), color: colors.muted },
    link: { color: colors.noteLink },
    buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
    code: { flexDirection: "row", alignItems: "flex-start", gap: 8, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface2, borderRadius: radii.sm, paddingVertical: 10, paddingLeft: 12, paddingRight: 8 },
    codeText: { flex: 1, minWidth: 0, fontFamily: fonts.mono, fontSize: t.ui, lineHeight: leading(t.ui, 1.55), color: colors.text },
    codeWrap: { overflowWrap: "anywhere" } as object,
    codeCopy: { flexShrink: 0 },
    aside: { marginTop: 20 },
    // A flat section: a hairline above it, no box, no fill, no radius.
    agent: { marginTop: space.x7, paddingTop: space.x7, gap: space.x3, borderTopWidth: 1, borderTopColor: colors.line },
    agentHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 },
    agentTitle: { fontFamily: fonts.body, fontSize: t.h3, fontWeight: "600", color: colors.text },
    prompt: { fontFamily: fonts.mono, fontSize: t.meta, lineHeight: leading(t.meta, 1.6), color: colors.text2, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radii.sm, padding: 12 },
    foot: { marginTop: 24, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.line },
  });
