import { useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { ViewSwitch } from "../design/components/ViewSwitch";
import { useCopy } from "../design/useCopy";
import { CopiedTick } from "../design/components/CopiedTick";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { fonts, leading, pointerType as t, radii, space } from "../design/tokens";
import { RowButton, RowDetail, RowNote, SettingsRow, useCompactSettings } from "../console/settings/rows/SettingsRow";
import { FlowGroup, FlowNote, FlowPage, FlowStep } from "../flow/Flow";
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

/**
 * `context.lc/download`: how to put Context on a Mac, a Linux computer or a
 * headless server so Tex can run jobs there, and a block of instructions to
 * hand a coding agent instead. Public, no sign-in. The words live in
 * `installGuide.ts`; this file only draws them.
 */
export function InstallPage({ initialTab = "mac" }: { initialTab?: InstallTab }) {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const compact = useCompactSettings();
  const [tab, setTab] = useState<InstallTab>(initialTab);
  const [showPrompt, setShowPrompt] = useState(false);
  const section = sectionFor(tab);

  return (
    <FlowPage title={INSTALL_TITLE} bar={{ back: { label: "Context", onPress: () => router.replace("/") } }}>
      <FlowNote>{INSTALL_LEAD}</FlowNote>
      <ViewSwitch
        options={INSTALL_SECTIONS.map((s) => ({ value: s.tab, label: compact ? s.shortLabel : s.label }))}
        value={tab}
        onChange={setTab}
        label="Install for"
        wrap
        optionTestID={(value) => `install-tab-${value}`}
      />
      {section.intro ? <FlowNote>{section.intro}</FlowNote> : null}

      <FlowGroup testID={`install-steps-${tab}`}>
        {section.steps.map((step, i) => (
          <Step key={step.title} n={i + 1} step={step} />
        ))}
      </FlowGroup>

      {section.aside ? (
        <View style={styles.aside}>
          <FlowNote>{section.aside}</FlowNote>
          {section.asideLinks?.map((link) => <TextLink key={link.href} label={link.label} onPress={() => openDownload(link.href)} />)}
        </View>
      ) : null}

      <FlowGroup title={AGENT_CARD_TITLE} testID="install-agent">
        <SettingsRow
          icon="chat"
          title="Paste this into Claude Code or Codex"
          value={AGENT_CARD_LEAD}
          wrap
          control={<CopyButton text={agentInstructions(tab)} name="Copy instructions" testID="install-agent-copy" />}
        />
        <RowDetail attached>
          <TextLink label={showPrompt ? "Hide the instructions" : "Read the instructions"} onPress={() => setShowPrompt((v) => !v)} testID="install-agent-toggle" />
          {showPrompt ? (
            <Text selectable style={styles.prompt} testID="install-agent-text">
              {agentInstructions(tab)}
            </Text>
          ) : null}
        </RowDetail>
      </FlowGroup>
      <FlowNote>{INSTALL_FOOT}</FlowNote>
    </FlowPage>
  );
}

/** A numbered thing to do, then what it needs: the downloads, or the lines to paste. */
function Step({ n, step }: { n: number; step: InstallStep }) {
  const styles = useThemedStyles(makeStyles);
  const more = step.links !== undefined || step.commands !== undefined || step.note !== undefined;
  return (
    <View>
      <FlowStep n={n} value={step.body}>
        {step.title}
      </FlowStep>
      {more ? (
        <RowDetail attached>
          {step.links ? (
            <View style={styles.buttons}>
              {step.links.map((link) => (
                <DownloadButton key={link.href} link={link} />
              ))}
            </View>
          ) : null}
          {step.commands ? <Code lines={step.commands} /> : null}
          {step.note ? <RowNote small>{step.note}</RowNote> : null}
        </RowDetail>
      ) : null}
    </View>
  );
}

function Code({ lines }: { lines: readonly string[] }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.code}>
      <Text selectable style={styles.codeText}>
        {lines.map((line, i) => (
          <Text key={line} style={styles.codeText}>
            {i > 0 ? "\n" : ""}
            <Text style={[styles.codeText, { color: colors.muted }]}>{"$ "}</Text>
            {line}
          </Text>
        ))}
      </Text>
      <CopyButton text={lines.join("\n")} name="Copy the command" />
    </View>
  );
}

function CopyButton({ text, name, testID }: { text: string; name: string; testID?: string }) {
  const { label, copied, copy } = useCopy(text);
  return <RowButton label={label} leading={<CopiedTick on={copied} />} accessibilityLabel={name} onPress={copy} testID={testID} />;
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
    aside: { flexDirection: "row", flexWrap: "wrap", columnGap: space.x3, rowGap: space.x1 },
    buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    code: { flexDirection: "row", alignItems: "center", gap: space.x3, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.popup, paddingVertical: 10, paddingLeft: 14, paddingRight: 10 },
    codeText: { flexShrink: 1, flexGrow: 1, minWidth: 0, fontFamily: fonts.mono, fontSize: t.ui, lineHeight: leading(t.ui, 1.55), color: colors.text, ...({ overflowWrap: "anywhere" } as object) },
    prompt: { fontFamily: fonts.mono, fontSize: t.ui, lineHeight: leading(t.ui, 1.6), color: colors.text2 },
  });
