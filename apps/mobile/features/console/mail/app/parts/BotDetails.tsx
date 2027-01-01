/**
 * A bot's panel, the same wherever it opens (Seyi, 2026-12-24: "can we use the same bot panel as the /mail page?"):
 * beside its chat in Agent Mail (`Details.tsx`), and from the Bots page, its own page and the office
 * (`files/folderPage/bots/BotPanel.tsx`). Its face and position, how it is doing and what it runs on, the helpers it
 * has at work, its files, then how it is set up. Whoever opens it says what it knows as a `BotView`.
 */

import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import type { BotSign } from "@context/shared/src/botSign.cjs";
import { Button } from "../../../../design/components/Button";
import { Loading } from "../../../../design/components/Loading";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { OneSolid, StandingButton } from "../../../../design/components/SolidButton";
import { TextLink } from "../../../../design/components/TextLink";
import { ViewSwitch } from "../../../../design/components/ViewSwitch";
import { layout, pointerType, space, touchType } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { isLive } from "../../../files/folderPage/bots/botHelpers";
import { BotHelpers } from "../../../files/folderPage/bots/BotHelpers";
import { BotLimit, BotSpend } from "../../../files/folderPage/bots/BotSpend";
import { serverFlash } from "../../../files/folderPage/bots/runSetup";
import { BotRunRows } from "../../../files/folderPage/bots/BotRunRows";
import { baseName } from "../../../files/paths";
import type { BotView } from "../ports";
import { listInset } from "./Bits";
import { BotNow } from "./BotNow";
import { useMailLook } from "./look";
import { Fact, Section } from "./Section";
import type { PageLink } from "./MailWords";

/** How long "Waking up" stands in for Wake now. */
const WOKEN_MS = 8_000;

/** A file open from the panel: whose, which, and where it is. */
export interface OpenFile {
  who: string;
  label: string;
  path: string;
  /** The page a link in it opened, in its place. */
  page?: PageLink;
}

/** One way out of the panel. */
export interface PanelLink {
  label: string;
  onPress: () => void;
  testID?: string;
}

export function BotDetails({
  face,
  name,
  seat,
  sign,
  bot,
  file,
  onFile,
  onHelper,
  links,
  children,
}: {
  /** Its picture, 72 across. */
  face: ReactNode;
  /** Null on its own page, whose title is its name. */
  name: string | null;
  /** The position it holds, or what it is; "" for nothing. */
  seat: string;
  sign: BotSign | undefined;
  /** Undefined while it is read, null where there is nothing to set. */
  bot: BotView | null | undefined;
  /** The path of the file open now. */
  file: string | null;
  onFile: (file: OpenFile) => void;
  /** Opens a helper's thread as a chat; absent, its note opens as a file does. */
  onHelper?: (path: string) => void;
  links: readonly PanelLink[];
  /** Sections only one place has, above the links. */
  children?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <OneSolid>
      <View style={styles.who}>
        {face}
        {name === null ? null : (
          <Text role="heading" aria-level={2} style={styles.name}>
            {name}
          </Text>
        )}
        {seat === "" ? null : (
          <Text style={[styles.muted, styles.seat, { fontSize: look.sub }]} testID="bot-panel-seat">
            {seat}
          </Text>
        )}
      </View>
      {bot === undefined ? (
        <View style={styles.pad}>
          <Loading style={listInset} words="Loading" />
        </View>
      ) : bot === null ? (
        <BotNow sign={sign} known={null} />
      ) : (
        <Body name={name} sign={sign} bot={bot} file={file} onFile={onFile} onHelper={onHelper} />
      )}
      {children}
      <OpenLinks links={links} />
    </OneSolid>
  );
}

export function OpenLinks({ links }: { links: readonly PanelLink[] }) {
  return links.length === 0 ? null : (
    <Section head="Open">
      {links.map((link) => (
        <Open key={link.label} {...link} />
      ))}
    </Section>
  );
}

function Open({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  const look = useMailLook();
  return (
    <View style={[lines.open, look.compact && lines.openTouch]}>
      <TextLink label={label} onPress={onPress} testID={testID} style={[{ fontSize: look.compact ? look.row : look.sub }, look.compact && lines.linkTouch]} />
    </View>
  );
}

function Body({
  name,
  sign,
  bot,
  file,
  onFile,
  onHelper,
}: {
  name: string | null;
  sign: BotSign | undefined;
  bot: BotView;
  file: string | null;
  onFile: (file: OpenFile) => void;
  onHelper: ((path: string) => void) | undefined;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [tab, setTab] = useState<"overview" | "settings" | "work">("overview");
  const [busy, setBusy] = useState<"wake" | "pause" | null>(null);
  const [woken, setWoken] = useState(false);
  // A wake is asked for once; if nothing came of it, it can be asked for again.
  useEffect(() => {
    if (!woken) return;
    const timer = setTimeout(() => setWoken(false), WOKEN_MS);
    return () => clearTimeout(timer);
  }, [woken]);
  // A fix in the status line can open a specific setting.
  useEffect(() => {
    if (bot.askMore) setTab("settings");
  }, [bot.askMore]);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (what: "wake" | "pause", run: () => Promise<string | null>) => {
    setBusy(what);
    const why = await run().catch(() => "That didn’t work. Try again.");
    setBusy(null);
    setProblem(why);
    if (what === "wake" && why === null) setWoken(true);
    if (what === "pause") setWoken(false);
  };
  const size = look.compact ? "lg" : "md";
  const known = bot.status === null ? null : [bot.status.words, bot.status.more].filter(Boolean).join(bot.status.first === true ? ". " : ", ");
  const { run } = bot;
  const overview = tab === "overview";
  const onComputer = run?.rows.run.runsOn === "computer";
  const paid = run && (!onComputer || serverFlash(run.rows.run));
  const helpers = bot.helpers ?? [];
  const active = helpers.filter(isLive);
  const openHelper = (helper: (typeof helpers)[number]) => (onHelper ? onHelper(helper.path) : onFile({ who: helper.task, label: "Helper", path: helper.path }));
  const words = { fontSize: look.compact ? look.row : look.sub };
  return (
    <>
      {/* What the runner last knew of a bot on Tex's system is not how it is doing now. */}
      <BotNow
        sign={bot.settings === undefined ? sign : undefined}
        known={known}
        where={bot.status?.first === true ? known : null}
        tone={bot.settings !== undefined && bot.status?.tone === "waiting" ? "waiting" : undefined}
        trouble={bot.trouble}
      >
        {bot.onChat === undefined && bot.onPause === undefined && (bot.onWake === undefined || bot.paused) ? null : (
          <View style={styles.acts}>
            {bot.onChat === undefined ? null : <StandingButton size={size} label="Chat" accessibilityLabel={name === null ? "Chat" : `Chat with ${name}`} onPress={bot.onChat} testID="bot-panel-chat" />}
            {bot.onWake === undefined || bot.paused ? null : (
              <Button
                kind="quiet"
                size={size}
                label={busy === "wake" || woken ? "Waking up" : "Wake now"}
                disabled={busy !== null || woken}
                onPress={() => void act("wake", bot.onWake!)}
                testID="bot-panel-wake"
              />
            )}
            {bot.onPause === undefined ? null : (
              <Button kind="quiet" size={size} label={bot.paused ? "Resume" : "Pause"} disabled={busy !== null} onPress={() => void act("pause", bot.onPause!)} testID="bot-panel-pause" />
            )}
          </View>
        )}
        {problem === null ? null : (
          <Text role="alert" style={[styles.problem, { fontSize: look.sub }]}>
            {problem}
          </Text>
        )}
      </BotNow>
      <ViewSwitch
        label="Bot panel"
        options={[
          { value: "overview", label: "Overview" },
          { value: "settings", label: "Settings" },
          { value: "work", label: "Work" },
        ]}
        value={tab}
        onChange={setTab}
        style={styles.tabs}
        {...(look.compact ? { minOptionHeight: layout.minTouchTarget, labelSize: touchType.ui } : {})}
        optionTestID={(value) => `bot-tab-${value}`}
      />
      {overview
        ? (bot.spend ??
          (paid && run.onRaise ? (
            <Section head="Today">
              <View style={styles.pad}>
                <BotSpend run={run.rows.run} now={run.now} editable={run.editable} onRaise={run.onRaise} />
              </View>
            </Section>
          ) : null))
        : null}
      {tab !== "settings" ? bot.work?.(overview) : null}
      {overview && !bot.work && helpers.length > 0 ? (
        <Section head="Recent work">
          <Fact label="Active helpers" value={String(active.length)} />
          <BotHelpers preview helpers={helpers} now={Date.now()} open={openHelper} selected={file} />
        </Section>
      ) : null}
      {tab === "work" && helpers.length > 0 ? (
        <Section head="Helpers" testID="bot-panel-helpers">
          <BotHelpers helpers={helpers} now={Date.now()} open={openHelper} selected={file} />
        </Section>
      ) : null}
      {tab === "work" && !bot.work && !helpers.length ? <Text style={[styles.muted, styles.hint]}>No work to show.</Text> : null}
      {overview &&
        bot.files.map((group) => (
          <Section key={`${group.of}/${group.what}`} head={`${group.of}, ${group.what}`}>
            {group.rows.map((row) =>
              row.path === null ? (
                <View key={row.label} style={[styles.row, look.compact && styles.rowTouch]}>
                  <Text style={[styles.muted, words]}>{row.label}</Text>
                  <Text style={[styles.muted, styles.value, words]}>None yet</Text>
                </View>
              ) : (
                <PressRow
                  key={row.label}
                  accessibilityLabel={`${group.of}, ${row.label}`}
                  selected={file === row.path}
                  onPress={() => onFile({ who: group.of, label: row.label, path: row.path! })}
                  style={[styles.row, look.compact && styles.rowTouch]}
                  hoverStyle={styles.hover}
                  selectedStyle={styles.on}
                  testID={`agent-mail-file-${group.what === "the bot" ? "bot" : "seat"}-${row.label === "Memory" ? "memory" : "agent"}`}
                >
                  <Text style={[styles.muted, words]}>{row.label}</Text>
                  <Text numberOfLines={1} style={[styles.ink, styles.value, words]}>
                    {isolateForDisplay(baseName(row.path))}
                  </Text>
                </PressRow>
              ),
            )}
          </Section>
        ))}
      {tab === "settings" ? (
        <>
          {bot.settings}
          {run === undefined ? null : (
            <>
              <Section head="How it runs">
                <View style={styles.pad}>
                  <BotRunRows {...run.rows} only={["harness", "order", "model"]} names={{ model: "Model set" }} />
                </View>
              </Section>
              {!paid ? null : (
                <Section head="Limits">
                  <View style={styles.pad}>
                    {run.onRaise === undefined ? null : <BotSpend run={run.rows.run} now={run.now} editable={run.editable} onRaise={run.onRaise} />}
                    <BotLimit run={run.rows.run} now={run.now} editable={run.editable} onLimit={run.onLimit} />
                    {!onComputer ? <BotRunRows {...run.rows} only={["batch"]} /> : null}
                  </View>
                </Section>
              )}
            </>
          )}
          {bot.facts.length === 0 ? null : (
            <Section head="Settings">
              {bot.facts.map((fact) => (
                <Fact key={fact.label} label={fact.label} value={fact.value} />
              ))}
            </Section>
          )}
          {run === undefined && bot.more === undefined ? null : (
            <Section head="Runtime and access" testID="bot-panel-more-rows">
              <View style={styles.pad}>
                {run === undefined ? null : (
                  <BotRunRows
                    {...run.rows}
                    only={[
                      "box",
                      "helpers",
                      "billing",
                      ...(run.rows.readOnly === true || run.rows.mine === false || (onComputer && !serverFlash(run.rows.run)) ? [] : (["keys"] as const)),
                      "runs_on",
                      "computer",
                      "environment",
                      "workspace",
                      "logins",
                    ]}
                    names={{ runs_on: "Hosting" }}
                  />
                )}
                {bot.more}
              </View>
            </Section>
          )}
        </>
      ) : null}
      {bot.hint === undefined ? null : (
        <Text style={[styles.muted, styles.hint]} testID="bot-panel-hint">
          {bot.hint}
        </Text>
      )}
    </>
  );
}

const lines = StyleSheet.create({
  open: { minHeight: 36, justifyContent: "center", paddingHorizontal: space.x5 },
  openTouch: { minHeight: 48 },
  // The words themselves are what is pressed, so they fill the row.
  linkTouch: { paddingVertical: 14 },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    seat: { textAlign: "center" },
    who: { alignItems: "center", paddingTop: space.x2, paddingHorizontal: space.x4, paddingBottom: space.x4 },
    name: { marginTop: space.x3, fontSize: pointerType.h3, lineHeight: 28, fontWeight: "600", color: colors.text },
    acts: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, paddingHorizontal: space.x5, paddingTop: space.x2 },
    problem: { color: colors.warnText, paddingHorizontal: space.x5, paddingTop: space.x2 },
    tabs: { paddingHorizontal: space.x5, marginBottom: space.x4 },
    pad: { paddingHorizontal: space.x5 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 36, paddingVertical: 6, paddingHorizontal: space.x5 },
    rowTouch: { minHeight: 48 },
    value: { flex: 1, textAlign: "right" },
    hover: { backgroundColor: colors.rowSelected },
    on: { backgroundColor: colors.rowSelected },
    ink: { color: colors.text },
    muted: { color: colors.muted },
    hint: { fontSize: touchType.meta, lineHeight: 18, paddingHorizontal: space.x5, paddingBottom: space.x5 },
  });
