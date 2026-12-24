/** Who a chat is with, beside it: a bot's status, its files and how it runs, or the two sides of a chat between others. */

import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { Button } from "../../../design/components/Button";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { pointerType, space, touchType } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { BotLimit } from "../../files/folderPage/areas/BotSpend";
import { BotRunRows } from "../../files/folderPage/areas/BotRunRows";
import { baseName } from "../../files/paths";
import { seatLine, shownName, shownSides } from "../data/names";
import type { PageLink } from "./MailWords";
import type { MailParty } from "../data/types";
import type { BotFile, BotView } from "../ports";
import { Loading } from "../../../design/components/Loading";
import { Bar, Key, listInset } from "./Bits";
import { BotNow } from "./BotNow";
import { MailFace } from "./Faces";
import { useMailLook } from "./look";
import { Fact, Section } from "./Section";

/** A file open from the panel: whose, which, and where it is. */
export interface OpenFile {
  who: string;
  label: BotFile["label"];
  path: string;
  /** The page a link in it opened, in its place. */
  page?: PageLink;
}

export function Details({
  parties,
  bot,
  file,
  onFile,
  onParty,
  onBotPage,
  onNote,
  onClose,
}: {
  parties: readonly MailParty[];
  /** The one bot's settings; undefined while read, null for none. */
  bot: BotView | null | undefined;
  /** The path of the file open now. */
  file: string | null;
  onFile: (file: OpenFile) => void;
  onParty: (party: MailParty) => void;
  onBotPage: (() => void) | null;
  /** Opens the note this mail is kept in; null until it is known. */
  onNote: (() => void) | null;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const one = parties.length === 1 ? parties[0]! : null;
  return (
    <View style={styles.panel} role="complementary" accessibilityLabel="Details" testID="agent-mail-details">
      <Bar>
        <View style={styles.grow} />
        <Key icon="close" label="Close details" onPress={onClose} testID="agent-mail-details-close" />
      </Bar>
      <ScrollView style={styles.grow} contentContainerStyle={styles.body}>
        {one === null ? (
          <Section head="Between">
            {shownSides(parties).map((party) => (
              <PressRow key={party.id} accessibilityLabel={[shownName(party), seatLine(party)].filter(Boolean).join(", ")} onPress={() => onParty(party)} style={[styles.row, look.compact && styles.rowTouch]} hoverStyle={styles.hover} testID={`agent-mail-side-${party.id}`}>
                <MailFace party={party} size={24} />
                <Text style={[styles.ink, { fontSize: look.compact ? look.row : look.sub }]}>{shownName(party)}</Text>
                <Text numberOfLines={1} style={[styles.muted, styles.value, { fontSize: look.sub }]}>{seatLine(party)}</Text>
              </PressRow>
            ))}
          </Section>
        ) : (
          <>
            <View style={styles.who}>
              <MailFace party={one} size={72} />
              <Text role="heading" aria-level={2} style={styles.name}>{shownName(one)}</Text>
              {seatLine(one) === "" ? null : <Text style={[styles.muted, styles.seat, { fontSize: look.sub }]}>{seatLine(one)}</Text>}
            </View>
            {bot === undefined ? <View style={styles.pad}><Loading style={listInset} words="Loading" /></View> : bot === null ? (one.kind === "bot" ? <BotNow party={one} known={null} /> : null) : <Bot party={one} bot={bot} file={file} onFile={onFile} />}
          </>
        )}
        {onBotPage === null && onNote === null ? null : (
          <Section head="Open">
            {one === null || onBotPage === null ? null : <Open label={`${shownName(one)}’s full page`} onPress={onBotPage} />}
            {onNote === null ? null : <Open label="This mail as a note" onPress={onNote} />}
          </Section>
        )}
      </ScrollView>
    </View>
  );
}

function Open({ label, onPress }: { label: string; onPress: () => void }) {
  const look = useMailLook();
  return (
    <View style={[lines.open, look.compact && lines.openTouch]}>
      <TextLink label={label} onPress={onPress} style={{ fontSize: look.compact ? look.row : look.sub }} />
    </View>
  );
}

function Bot({ party, bot, file, onFile }: { party: MailParty; bot: BotView; file: string | null; onFile: (file: OpenFile) => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<"wake" | "pause" | null>(null);
  const [woken, setWoken] = useState(false);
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
  const { run } = bot;
  const words = { fontSize: look.compact ? look.row : look.sub };
  return (
    <>
      <BotNow party={party} known={bot.status === null ? null : [bot.status.words, bot.status.more].filter(Boolean).join(", ")}>
        {bot.onPause === undefined && (bot.onWake === undefined || bot.paused) ? null : (
          <View style={styles.acts}>
            {bot.onWake === undefined || bot.paused ? null : <Button kind="quiet" size={size} label={busy === "wake" || woken ? "Waking up" : "Wake now"} disabled={busy !== null || woken} onPress={() => void act("wake", bot.onWake!)} testID="agent-mail-wake" />}
            {bot.onPause === undefined ? null : <Button kind="quiet" size={size} label={bot.paused ? "Resume" : "Pause"} disabled={busy !== null} onPress={() => void act("pause", bot.onPause!)} testID="agent-mail-pause" />}
          </View>
        )}
        {problem === null ? null : <Text role="alert" style={[styles.problem, { fontSize: look.sub }]}>{problem}</Text>}
      </BotNow>
      {bot.files.map((group) => (
        <Section key={group.what} head={`${group.of}, ${group.what}`}>
          {group.rows.map((row) =>
            row.path === null ? (
              <View key={row.label} style={[styles.row, look.compact && styles.rowTouch]}>
                <Text style={[styles.muted, words]}>{row.label}</Text>
                <Text style={[styles.muted, styles.value, words]}>None yet</Text>
              </View>
            ) : (
              <PressRow key={row.label} accessibilityLabel={`${group.of}, ${row.label}`} selected={file === row.path} onPress={() => onFile({ who: group.of, label: row.label, path: row.path! })} style={[styles.row, look.compact && styles.rowTouch]} hoverStyle={styles.hover} selectedStyle={styles.on} testID={`agent-mail-file-${group.what === "the bot" ? "bot" : "seat"}-${row.label === "Memory" ? "memory" : "agent"}`}>
                <Text style={[styles.muted, words]}>{row.label}</Text>
                <Text numberOfLines={1} style={[styles.ink, styles.value, words]}>{isolateForDisplay(baseName(row.path))}</Text>
              </PressRow>
            ),
          )}
        </Section>
      ))}
      {run === undefined ? null : (
        <>
          <Section head="Settings">
            <View style={styles.pad}><BotRunRows {...run.rows} only={["harness", "model"]} names={{ model: "Model set" }} /></View>
          </Section>
          {/* A bot on a computer has no spend to limit and no mail batch: its model use is the computer owner's own plan. */}
          {run.rows.run.runsOn === "computer" ? null : (
            <Section head="Limits">
              <View style={styles.pad}>
                <BotLimit run={run.rows.run} now={run.now} editable={run.editable} onLimit={run.onLimit} />
                <BotRunRows {...run.rows} only={["batch"]} />
              </View>
            </Section>
          )}
          {more ? (
            <Section head="More">
              <View style={styles.pad}><BotRunRows {...run.rows} only={["helpers", "box", "billing", "keys", "runs_on", "computer", "environment", "workspace"]} /></View>
            </Section>
          ) : null}
          <View style={styles.section}>
            <Open label={more ? "Fewer settings" : "More settings"} onPress={() => setMore(!more)} />
          </View>
        </>
      )}
      {bot.facts.length === 0 ? null : (
        <Section head="Settings">
          {bot.facts.map((fact) => <Fact key={fact.label} label={fact.label} value={fact.value} />)}
        </Section>
      )}
      {bot.hint === undefined ? null : <Text style={[styles.muted, styles.hint]}>{bot.hint}</Text>}
    </>
  );
}

const lines = StyleSheet.create({
  open: { minHeight: 36, justifyContent: "center", paddingHorizontal: space.x5 },
  openTouch: { minHeight: 48 },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { flex: 1, minHeight: 0 },
    grow: { flex: 1 },
    body: { paddingBottom: space.x4 },
    seat: { textAlign: "center" },
    who: { alignItems: "center", paddingTop: space.x2, paddingHorizontal: space.x4, paddingBottom: space.x4 },
    name: { marginTop: space.x3, fontSize: pointerType.h3, lineHeight: 28, fontWeight: "600", color: colors.text },
    acts: { flexDirection: "row", gap: space.x2, paddingHorizontal: space.x5, paddingTop: space.x2 },
    problem: { color: colors.warnText, paddingHorizontal: space.x5, paddingTop: space.x2 },
    section: { paddingBottom: space.x5 },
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
